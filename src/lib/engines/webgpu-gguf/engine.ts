// The webgpu-gguf backend: hand-written WGSL kernels over the official GGUF files.
// Weights stream from openSource() (OPFS cache or HTTP Range) straight into GPU buffers.

import type {
	DecoderId,
	DeviceInfo,
	ModelFamily,
	ProgressFn,
	YuE2Backend
} from '../../yue2/backend';
import { GGUF, GGUF_DECODERS, hfUrl, type HFFile } from '../../yue2/models';
import { openSource } from '../../yue2/storage';
import { parseGGUF, type ByteSource, type GGUFFile } from './gguf';
import { Gpu } from './gpu';
import { Backbone, loadARWeights, loadNARWeights, readConfig, type LMConfig } from './model';
import { VaeRunner, freeVae, loadVae } from './vae';
import { WeightLoader } from './weights';

interface Opened {
	file: HFFile;
	src: ByteSource;
	gguf: GGUFFile;
}

export interface EngineStats {
	/** Last load: bytes read and ms spent reading / total. */
	load?: { bytes: number; readMs: number; ms: number };
}

export class WebGpuGgufBackend implements YuE2Backend {
	readonly id = 'webgpu-gguf' as const;
	gpu = new Gpu();
	lm!: Backbone;
	private vae: VaeRunner | null = null;
	private vaeId: DecoderId | null = null;
	private arKey = '';
	private narKey = '';
	private opened = new Map<string, Opened>();
	private layersHint = 0;
	stats: EngineStats = {};

	async init(): Promise<DeviceInfo> {
		if (!this.gpu.device) {
			await this.gpu.init();
			this.lm = new Backbone(this.gpu);
		}
		const i = this.gpu.info;
		return { adapter: i.adapter, features: i.features, limits: i.limits };
	}

	private async open(file: HFFile, onProgress?: ProgressFn): Promise<Opened> {
		const url = hfUrl(file);
		let o = this.opened.get(url);
		if (o) return o;
		const name = file.path.split('/').pop()!;
		const src = await openSource(url, {
			size: file.size,
			onProgress: (loaded, total) => onProgress?.({ label: `Downloading ${name}`, loaded, total })
		});
		const gguf = await parseGGUF(src);
		o = { file, src, gguf };
		this.opened.set(url, o);
		return o;
	}

	/** The opened GGUF of a model (validation helpers read tensors from it). */
	async openModel(model: ModelFamily, weights: string) {
		return this.open(this.ggufFile(model, weights));
	}

	private ggufFile(model: ModelFamily, weights: string): HFFile {
		const f = (GGUF[model] as Record<string, HFFile>)[weights];
		if (!f) throw new Error(`No GGUF ${weights} for ${model}`);
		return f;
	}

	private loader(o: Opened, label: string, onProgress?: ProgressFn) {
		return new WeightLoader(this.gpu, o.src, o.gguf, (loaded, total) =>
			onProgress?.({ label, loaded, total })
		);
	}

	private setConfig(cfg: LMConfig) {
		if (this.lm.cfg && this.lm.cfg.layers !== cfg.layers && this.lm.kv.allocated)
			this.lm.kv.reset();
		this.lm.cfg = cfg;
		this.layersHint = cfg.layers;
	}

	async loadAR(model: ModelFamily, weights: string, onProgress?: ProgressFn) {
		const key = `${model}/${weights}`;
		if (this.lm.ar && this.arKey === key) return;
		await this.unloadAR();
		const o = await this.open(this.ggufFile(model, weights), onProgress);
		const cfg = readConfig(o.gguf);
		this.setConfig(cfg);
		const t0 = performance.now();
		const ld = this.loader(o, `Uploading the music tower (${o.file.path})`, onProgress);
		const mark = this.gpu.mark();
		try {
			this.lm.ar = await loadARWeights(ld, cfg);
		} catch (e) {
			this.gpu.freeSince(mark); // a failed load leaves nothing behind
			throw e;
		} finally {
			ld.dispose();
		}
		await this.gpu.sync();
		this.stats.load = { bytes: ld.done, readMs: ld.readMs, ms: performance.now() - t0 };
		this.arKey = key;
	}

	async unloadAR() {
		this.lm.freeAR();
		this.arKey = '';
	}

	async loadNAR(model: ModelFamily, weights: string, onProgress?: ProgressFn) {
		const key = `${model}/${weights}`;
		if (this.lm.nar && this.narKey === key) return;
		await this.unloadNAR();
		const o = await this.open(this.ggufFile(model, weights), onProgress);
		const cfg = readConfig(o.gguf);
		this.setConfig(cfg);
		const t0 = performance.now();
		const ld = this.loader(o, `Uploading the sound tower (${o.file.path})`, onProgress);
		const mark = this.gpu.mark();
		try {
			this.lm.nar = await loadNARWeights(ld, cfg);
		} catch (e) {
			this.gpu.freeSince(mark);
			throw e;
		} finally {
			ld.dispose();
		}
		await this.gpu.sync();
		this.stats.load = { bytes: ld.done, readMs: ld.readMs, ms: performance.now() - t0 };
		this.narKey = key;
	}

	async unloadNAR() {
		this.lm.freeNAR();
		this.narKey = '';
	}

	async loadVAE(decoder: DecoderId, onProgress?: ProgressFn) {
		if (this.vae && this.vaeId === decoder) return;
		await this.unloadVAE();
		const o = await this.open(GGUF_DECODERS[decoder], onProgress);
		const t0 = performance.now();
		const ld = this.loader(
			o,
			`Uploading the decoder (${o.file.path.split('/').pop()})`,
			onProgress
		);
		const mark = this.gpu.mark();
		let w;
		try {
			w = await loadVae(ld, o.gguf);
		} catch (e) {
			this.gpu.freeSince(mark);
			throw e;
		} finally {
			ld.dispose();
		}
		await this.gpu.sync();
		this.stats.load = { bytes: ld.done, readMs: ld.readMs, ms: performance.now() - t0 };
		this.vae = new VaeRunner(this.gpu, w);
		this.vaeId = decoder;
	}

	async unloadVAE() {
		if (this.vae) {
			freeVae(this.gpu, this.vae.w);
			this.vae.dispose();
		}
		this.vae = null;
		this.vaeId = null;
	}

	// ---------------------------------------------------------------- KV cache

	async kvConfigure(sets: number, rows: number) {
		if (sets < 1 || rows < 1) throw new Error('kvConfigure: sets and rows must be positive');
		this.lm.kv.configure(sets, rows, this.lm.kv.allocated ? 0 : this.layersHint);
		await this.gpu.sync();
	}

	kvLength(set: number): number {
		return this.lm.kv.lens[set] ?? 0;
	}

	kvTrim(set: number, len: number) {
		const kv = this.lm.kv;
		if (set >= kv.sets) throw new Error(`kvTrim: no set ${set}`);
		kv.lens[set] = Math.max(0, Math.min(kv.lens[set], len));
	}

	async kvCopy(src: number, dst: number) {
		const kv = this.lm.kv;
		if (src >= kv.sets || dst >= kv.sets)
			throw new Error(`kvCopy: sets ${src} -> ${dst} out of range`);
		if (src === dst) return;
		if (kv.allocated) kv.copySet(src, dst);
		else kv.lens[dst] = kv.lens[src];
	}

	async kvFree() {
		this.lm.kv.reset();
		await this.gpu.sync();
	}

	// ---------------------------------------------------------------- forward passes

	async arForward(set: number, tokens: Int32Array, row0: number, rows: number) {
		if (!this.lm.ar) throw new Error('arForward: the music tower is not loaded');
		if (set >= this.lm.kv.sets) throw new Error(`arForward: no KV set ${set}`);
		if (!tokens.length) throw new Error('arForward: no tokens');
		return this.lm.prefill(set, tokens, row0, rows);
	}

	async arForwardBatch(tokens: Int32Array, sets: Int32Array, row0: number, rows: number) {
		if (!this.lm.ar) throw new Error('arForwardBatch: the music tower is not loaded');
		return this.lm.decode(tokens, sets, row0, rows);
	}

	async narVelocity(x: Float32Array, T: number, arLen: number, set: number, t: number) {
		if (!this.lm.nar) throw new Error('narVelocity: the sound tower is not loaded');
		return this.lm.narVelocity(x, T, arLen, set, t);
	}

	async vaeDecode(
		latents: Float32Array,
		T: number,
		onProgress?: (done: number, total: number) => void
	) {
		if (!this.vae) throw new Error('vaeDecode: no decoder loaded');
		return this.vae.decode(latents, T, onProgress);
	}

	async dispose() {
		await this.unloadVAE();
		this.lm?.dispose();
		this.gpu.destroy();
		this.opened.clear();
	}
}

export async function createBackend(): Promise<YuE2Backend> {
	return new WebGpuGgufBackend();
}
