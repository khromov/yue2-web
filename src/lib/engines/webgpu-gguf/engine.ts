// The webgpu-gguf backend: hand-written WGSL kernels over the official GGUF files.
// Weights stream from openSource() (OPFS cache or HTTP Range) straight into GPU buffers.

import type {
	DecoderId,
	DeviceInfo,
	ModelFamily,
	ProgressFn,
	YuE2Backend
} from '../../yue2/backend';
import { DECODER_FILES, GGUF, hfUrl, type HFFile } from '../../yue2/models';
import { openSource } from '../../yue2/storage';
import { parseGGUF, type ByteSource, type TensorFile } from './gguf';
import { Gpu } from './gpu';
import { SUBGROUP_PROBE, minWorkgroupBytes } from './kernels';
import { enableFastMode } from './fastcheck';
import { browserDevice, pacedByDefault } from './pacing';
import { Backbone, loadARWeights, loadNARWeights, readConfig, type LMConfig } from './model';
import { decoderTensorName, parseSafetensors } from './safetensors';
import { UpscalerRunner, freeUpscaler, loadUpscaler } from './upscaler';
import { VaeRunner, freeVae, loadVae } from './vae';
import { WeightLoader } from './weights';

interface Opened {
	file: HFFile;
	src: ByteSource;
	table: TensorFile;
}

export interface EngineStats {
	/** Last load: bytes read and ms spent reading / total. */
	load?: { bytes: number; readMs: number; ms: number };
}

const isSet = (s: number, sets: number) => Number.isInteger(s) && s >= 0 && s < sets;

export class WebGpuGgufBackend implements YuE2Backend {
	readonly id = 'webgpu-gguf' as const;
	gpu = new Gpu();
	lm!: Backbone;
	private vae: VaeRunner | null = null;
	/** In front of the 256 chain's decoder. */
	private upscaler: UpscalerRunner | null = null;
	private vaeId: DecoderId | null = null;
	private arKey = '';
	private narKey = '';
	private opened = new Map<string, Opened>();
	private layersHint = 0;
	stats: EngineStats = {};

	/** Latent frames per decoder tile (derived from the device's binding limit). */
	get vaeCore(): number {
		return this.vae?.tileCore ?? 0;
	}

	private fast = true;

	/**
	 * Fast mode (backend.ts): faster kernels that change rounding only; off = the exact kernels.
	 * The first time it is turned on (with the device up), the subgroup probe and the self-test
	 * run (fastcheck.ts enableFastMode); with fast mode off neither ever runs.
	 */
	async setFastMode(on: boolean) {
		this.fast = on;
		if (!this.lm) return;
		this.lm.fast = on;
		if (on && !this.lm.fastReady) await enableFastMode(this.lm, () => this.probeSubgroups());
	}

	/** Paced mode as asked: true, false, or null for this device's default (pacing.ts). */
	private pacing: boolean | null = null;
	/** The page's word that this is a phone or tablet (an iPad, which names itself a Mac). */
	private mobile = false;

	/**
	 * Paced mode (Gpu.paced): the GPU handed a layer or a chunk of rows at a time, each waited for,
	 * so a phone's display keeps drawing. Same results, slower. Returns whether it is on (false
	 * before the device is up: init applies what was asked).
	 */
	setPacing(pref: boolean | null, mobile = this.mobile): boolean {
		this.pacing = pref;
		this.mobile = mobile;
		if (!this.gpu.device || this.gpu.destroyed) return false;
		const d = browserDevice();
		this.gpu.paced = pref ?? pacedByDefault(this.gpu.info.vendor, d.userAgent, d.mobile || mobile);
		return this.gpu.paced;
	}

	/** True once the device is lost: the session disposes this backend and makes a new one. */
	get lost(): boolean {
		return !!this.gpu.lost;
	}

	async init(): Promise<DeviceInfo> {
		if (!this.gpu.device) {
			await this.gpu.init();
			try {
				const need = minWorkgroupBytes(this.gpu.info.f16);
				if (this.gpu.wgMem < need)
					throw new Error(
						`This GPU gives a compute kernel ${this.gpu.wgMem} bytes of shared (workgroup) memory; the WebGPU engine needs at least ${need}. Try the ONNX engine or another browser or GPU.`
					);
				this.lm = new Backbone(this.gpu);
				this.lm.fast = this.fast;
				this.setPacing(this.pacing);
			} catch (e) {
				// a failed start leaves no device behind (the session drops this backend)
				if (!this.gpu.destroyed) this.gpu.destroy();
				throw e;
			}
		}
		const i = this.gpu.info;
		return { adapter: i.adapter, features: i.features, limits: i.limits };
	}

	/**
	 * Fast mode's subgroup kernels hand values between the lanes of 16 (or 32) consecutive
	 * invocations: measure that a 256-invocation kernel's lanes are in invocation order with one
	 * size (gpu.info.subgroupLinear). Any failure leaves it 0: those kernels are not used.
	 */
	private async probeSubgroups() {
		const g = this.gpu;
		if (!g.info.subgroups) return;
		let b: GPUBuffer | null = null;
		let size = 0;
		// errors in scopes: an asynchronous uncaptured error must not outlive the probe
		g.device.pushErrorScope('internal');
		g.device.pushErrorScope('validation');
		try {
			b = g.buffer(256 * 3 * 4, 'subgroup probe');
			g.dispatch(SUBGROUP_PROBE, [b], null, 1, 'subgroup_probe');
			const o = new Uint32Array(await g.read(b, 0, 256 * 3 * 4));
			const n = o[1];
			let ok = n >= 4 && n <= 128 && (n & (n - 1)) === 0;
			// lane li % n, one size, and the subgroup's first invocation li - lane: in order
			for (let i = 0; ok && i < 256; i++)
				ok = o[3 * i] === i % n && o[3 * i + 1] === n && o[3 * i + 2] === i - (i % n);
			if (ok) size = n;
		} catch (e) {
			console.warn('Subgroup probe failed; fast mode keeps its subgroup-free kernels', e);
			if (!g.destroyed) g.discard();
		} finally {
			const v = await g.device.popErrorScope();
			const i = await g.device.popErrorScope();
			if (v || i) {
				console.warn('Subgroup probe failed; fast mode keeps its subgroup-free kernels', v ?? i);
				size = 0;
			}
			g.info.subgroupLinear = size;
			g.free(b ?? undefined);
		}
	}

	/**
	 * Run a call that queues GPU work; if it fails, drop whatever it queued but did not submit
	 * (those dispatches may reference buffers the error path frees), then the towers' scratch
	 * buffers and decode recordings: one the device could not create (out of memory) stays invalid,
	 * and kept for reuse it would fail every later pass. The next pass makes them anew.
	 */
	private async guard<T>(f: () => Promise<T>): Promise<T> {
		try {
			return await f();
		} catch (e) {
			if (!this.gpu.destroyed) {
				this.gpu.discard();
				this.lm.freeScratch();
			}
			throw e;
		}
	}

	private async open(file: HFFile, onProgress?: ProgressFn, signal?: AbortSignal): Promise<Opened> {
		const url = hfUrl(file);
		let o = this.opened.get(url);
		if (o) return o;
		const name = file.path.split('/').pop()!;
		const src = await openSource(url, {
			size: file.size,
			signal,
			onProgress: (loaded, total) => onProgress?.({ label: `Downloading ${name}`, loaded, total })
		});
		const table = await (name.endsWith('.safetensors')
			? parseSafetensors(src, decoderTensorName)
			: parseGGUF(src));
		o = { file, src, table };
		this.opened.set(url, o);
		return o;
	}

	/** The opened file of a model (validation helpers read tensors from it). */
	async openModel(model: ModelFamily, weights: string) {
		return this.open(this.ggufFile(model, weights));
	}

	private ggufFile(model: ModelFamily, weights: string): HFFile {
		const f = (GGUF[model] as Record<string, HFFile> | undefined)?.[weights];
		if (!f) throw new Error(`No GGUF ${weights} for ${model}`);
		return f;
	}

	private loader(o: Opened, label: string, onProgress?: ProgressFn, signal?: AbortSignal) {
		return new WeightLoader(
			this.gpu,
			o.src,
			o.table,
			(loaded, total) => onProgress?.({ label, loaded, total }),
			signal
		);
	}

	private setConfig(cfg: LMConfig) {
		if (this.lm.cfg && this.lm.cfg.layers !== cfg.layers && this.lm.kv.allocated)
			this.lm.kv.reset();
		this.lm.cfg = cfg;
		this.layersHint = cfg.layers;
	}

	/**
	 * Upload weights with `load`; a failure (read error, abort, out of memory, a validation error
	 * surfaced by the final sync) frees everything allocated since the start and rethrows.
	 */
	private async upload<T>(ld: WeightLoader, load: () => Promise<T>): Promise<T> {
		const mark = this.gpu.mark();
		try {
			const r = await load();
			await this.gpu.sync();
			return r;
		} catch (e) {
			this.gpu.discard();
			this.gpu.freeSince(mark);
			throw e;
		} finally {
			ld.dispose();
		}
	}

	async loadAR(model: ModelFamily, weights: string, onProgress?: ProgressFn, signal?: AbortSignal) {
		signal?.throwIfAborted();
		const key = `${model}/${weights}`;
		if (this.lm.ar && this.arKey === key) return;
		await this.unloadAR();
		const o = await this.open(this.ggufFile(model, weights), onProgress, signal);
		const cfg = readConfig(o.table);
		this.setConfig(cfg);
		const t0 = performance.now();
		const ld = this.loader(o, `Uploading the music tower (${o.file.path})`, onProgress, signal);
		this.lm.ar = await this.upload(ld, () => loadARWeights(ld, cfg));
		this.stats.load = { bytes: ld.done, readMs: ld.readMs, ms: performance.now() - t0 };
		this.arKey = key;
	}

	async unloadAR() {
		this.lm.freeAR();
		this.arKey = '';
	}

	async loadNAR(
		model: ModelFamily,
		weights: string,
		onProgress?: ProgressFn,
		signal?: AbortSignal
	) {
		signal?.throwIfAborted();
		const key = `${model}/${weights}`;
		if (this.lm.nar && this.narKey === key) return;
		await this.unloadNAR();
		const o = await this.open(this.ggufFile(model, weights), onProgress, signal);
		const cfg = readConfig(o.table);
		this.setConfig(cfg);
		const t0 = performance.now();
		const ld = this.loader(o, `Uploading the sound tower (${o.file.path})`, onProgress, signal);
		this.lm.nar = await this.upload(ld, () => loadNARWeights(ld, cfg));
		this.stats.load = { bytes: ld.done, readMs: ld.readMs, ms: performance.now() - t0 };
		this.narKey = key;
	}

	async unloadNAR() {
		this.lm.freeNAR();
		this.narKey = '';
	}

	async loadVAE(decoder: DecoderId, onProgress?: ProgressFn, signal?: AbortSignal) {
		signal?.throwIfAborted();
		if (this.vae && this.vaeId === decoder) return;
		await this.unloadVAE();
		const files = DECODER_FILES[decoder] as HFFile[] | undefined;
		if (!files) throw new Error(`No decoder ${decoder}`);
		const opened: Opened[] = [];
		for (const f of files) opened.push(await this.open(f, onProgress, signal));
		const t0 = performance.now();
		const [ld, up] = opened.map((o) =>
			this.loader(o, `Uploading the decoder (${o.file.path.split('/').pop()})`, onProgress, signal)
		);
		// the runner sizes its tiles from the device limits and refuses a device too small for them
		[this.vae, this.upscaler] = await this.upload(ld, async () => [
			new VaeRunner(this.gpu, await loadVae(ld, opened[0].table)),
			up ? new UpscalerRunner(this.gpu, await loadUpscaler(up)) : null
		]);
		const sum = (f: (l: WeightLoader) => number) => f(ld) + (up ? f(up) : 0);
		this.stats.load = {
			bytes: sum((l) => l.done),
			readMs: sum((l) => l.readMs),
			ms: performance.now() - t0
		};
		this.vaeId = decoder;
	}

	async unloadVAE() {
		if (this.vae) {
			freeVae(this.gpu, this.vae.w);
			this.vae.dispose();
		}
		if (this.upscaler) {
			freeUpscaler(this.gpu, this.upscaler.w);
			this.upscaler.dispose();
		}
		this.vae = null;
		this.upscaler = null;
		this.vaeId = null;
	}

	// ---------------------------------------------------------------- KV cache

	async kvConfigure(sets: number, rows: number) {
		if (!(Number.isInteger(sets) && sets >= 1 && Number.isInteger(rows) && rows >= 1))
			throw new Error(`kvConfigure: invalid shape ${sets} sets x ${rows} rows`);
		await this.guard(() =>
			this.lm.kv.configure(sets, rows, this.lm.kv.allocated ? 0 : this.layersHint)
		);
	}

	kvLength(set: number): number {
		return this.lm.kv.lens[set] ?? 0;
	}

	kvTrim(set: number, len: number) {
		const kv = this.lm.kv;
		if (!isSet(set, kv.sets))
			throw new Error(`kvTrim: no KV set ${set} (the cache has ${kv.sets})`);
		if (!(Number.isInteger(len) && len >= 0)) throw new Error(`kvTrim: invalid length ${len}`);
		kv.lens[set] = Math.min(kv.lens[set], len);
	}

	async kvCopy(src: number, dst: number) {
		const kv = this.lm.kv;
		if (!isSet(src, kv.sets) || !isSet(dst, kv.sets))
			throw new Error(`kvCopy: sets ${src} -> ${dst} out of range (the cache has ${kv.sets})`);
		if (src === dst) return;
		if (kv.allocated) await this.guard(() => kv.copySet(src, dst));
		else kv.lens[dst] = kv.lens[src];
	}

	async kvFree() {
		this.lm.kv.reset();
		await this.gpu.sync();
	}

	// ---------------------------------------------------------------- forward passes

	/** rows = 0: no logits wanted (backend.ts), the LM head is skipped. */
	private checkRows(row0: number, rows: number) {
		const V = this.lm.cfg?.vocab ?? 0;
		if (!(
			Number.isInteger(row0) &&
			Number.isInteger(rows) &&
			row0 >= 0 &&
			rows >= 0 &&
			row0 + rows <= V
		))
			throw new Error(`Logit rows [${row0}, ${row0 + rows}) are outside the vocabulary of ${V}`);
	}

	async arForward(set: number, tokens: Int32Array, row0: number, rows: number) {
		if (!this.lm.ar) throw new Error('arForward: the music tower is not loaded');
		if (!isSet(set, this.lm.kv.sets))
			throw new Error(`arForward: no KV set ${set} (the cache has ${this.lm.kv.sets})`);
		if (!tokens.length) throw new Error('arForward: no tokens');
		this.checkRows(row0, rows);
		return this.guard(() => this.lm.prefill(set, tokens, row0, rows));
	}

	async arForwardBatch(tokens: Int32Array, sets: Int32Array, row0: number, rows: number) {
		if (!this.lm.ar) throw new Error('arForwardBatch: the music tower is not loaded');
		this.checkRows(row0, rows);
		return this.guard(() => this.lm.decode(tokens, sets, row0, rows));
	}

	async narVelocity(x: Float32Array, T: number, arLen: number, set: number, t: number) {
		if (!this.lm.nar) throw new Error('narVelocity: the sound tower is not loaded');
		if (!(Number.isInteger(T) && T >= 1) || x.length < T * 64)
			throw new Error(`narVelocity: ${x.length} values cannot hold ${T} frames of 64`);
		if (!(Number.isInteger(arLen) && arLen >= 1))
			throw new Error(`narVelocity: invalid prefix ${arLen}`);
		if (!isSet(set, this.lm.kv.sets)) throw new Error(`narVelocity: no KV set ${set}`);
		if (!Number.isFinite(t)) throw new Error(`narVelocity: invalid time ${t}`);
		return this.guard(() => this.lm.narVelocity(x, T, arLen, set, t));
	}

	async vaeDecode(
		latents: Float32Array,
		T: number,
		onProgress?: (done: number, total: number) => void,
		signal?: AbortSignal
	) {
		if (!this.vae) throw new Error('vaeDecode: no decoder loaded');
		const vae = this.vae;
		vae.fast = this.lm.fastFor('gemm');
		const up = this.upscaler;
		if (!up) return this.guard(() => vae.decode(latents, T, onProgress, signal));
		if (!(Number.isInteger(T) && T >= 1) || latents.length < T * 64)
			throw new Error(`vaeDecode: ${latents.length} values cannot hold ${T} frames of 64`);
		up.fast = vae.fast;
		return this.guard(async () =>
			vae.decode(await up.run(latents, T, signal), T, onProgress, signal)
		);
	}

	/** Release everything, device included. Safe on a lost device and when called again. */
	async dispose() {
		if (this.gpu.destroyed) return;
		try {
			if (this.lm) {
				await this.unloadVAE();
				this.lm.dispose();
			}
		} finally {
			this.gpu.destroy();
			this.opened.clear();
		}
	}
}

export async function createBackend(): Promise<YuE2Backend> {
	return new WebGpuGgufBackend();
}
