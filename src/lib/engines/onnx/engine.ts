// The onnx-webgpu engine: onnxruntime-web (WebGPU EP) running the graphs of tools/onnx/.
//
// Towers are split into segment graphs of a few layers (each with its own weights file, so a
// load never holds more than one segment's bytes in JS memory). A forward runs the segments in
// turn, the hidden state staying on the GPU between them. The KV cache is ours (kv.ts): its
// buffers are bound to every AR segment as GroupQueryAttention's past and present tensors (written
// in place) and read by the NAR segments. See docs/ENGINE_CONTRACT.md and tools/onnx/README.md.

import type {
	BackendId,
	DecoderId,
	DeviceInfo,
	ModelFamily,
	ProgressFn,
	YuE2Backend
} from '../../yue2/backend';
import { FRAME_RATE, HOP, LATENT_DIM } from '../../yue2/constants';
import { hfUrl, type HFFile } from '../../yue2/models';
import { openSource } from '../../yue2/storage';
import { DECODER_GRAPHS, LM_VARIANTS, type GraphEntry, type LmVariant } from './catalog';
import { ONNX_REPOS } from './descriptor';
import { KvCache } from './kv';
import { framePosEmbed, narChunks, ropeRows, timestepFeatures, vaeWindows } from './math';
import { loadOrt, type Ort, type OrtSession, type OrtTensor } from './ort';

const H = 2048;
const HD = 128;
/** Prefill chunk: bounds the activations (and attention scores) of one AR call. */
const PREFILL_CHUNK = 512;
/** Sequences one AR graph call carries (SLOTS in tools/onnx/export_lm.py). */
const SLOTS = 3;
/** VAE tile core in latent frames (plus the decoder's receptive field each side): onnxruntime-web keeps
 * every intermediate of a tile alive, so the GPU memory of the decoder grows with the tile. */
const VAE_CORE = 128;

// A 67-byte model (y = x + x) that makes onnxruntime create its WebGPU device in init().
const PROBE_MODEL =
	'CAo6OQoOCgF4CgF4EgF5IgNBZGQSBXByb2JlWg8KAXgSCgoICAESBAoCCAFiDwoBeRIKCggIARIECgIIAUIECgAQFQ==';

type Feeds = Record<string, OrtTensor>;

/**
 * Session config entries of every session (the first one creates onnxruntime's WebGPU context,
 * which reads its buffer-cache settings from them). Dev override: globalThis.__onnxExtra.
 */
function sessionExtra(): Record<string, string> {
	return (globalThis as { __onnxExtra?: Record<string, string> }).__onnxExtra ?? {};
}

/** WebGPU EP options that configure onnxruntime's context (see openContext). */
function contextOptions(mode: 'lm' | 'vae'): Record<string, unknown> {
	return mode === 'vae' ? { storageBufferCacheMode: 'lazyRelease' } : {};
}

/** WebGPU EP options of every session (dev override: globalThis.__onnxEpOptions). */
function epOptions(): Record<string, unknown> {
	return (globalThis as { __onnxEpOptions?: Record<string, unknown> }).__onnxEpOptions ?? {};
}

interface Segment {
	session: OrtSession;
	layers: [number, number];
}

interface ArTower {
	key: string;
	variant: LmVariant;
	embed: OrtSession;
	segments: Segment[];
	heads: { abc: OrtSession; semantic: OrtSession };
	headRange: { abc: [number, number]; semantic: [number, number] };
}

interface NarTower {
	key: string;
	variant: LmVariant;
	/** nar_in, then per layer nar_kv<l> (once per evaluation) and nar_attn<l> (per query chunk). */
	input: OrtSession;
	kv: OrtSession[];
	attn: OrtSession[];
}

/** GPU-resident inputs of the NAR for one shape: pe, cos, sin, and the layers' hidden states. */
interface NarConst {
	key: string;
	tensors: Feeds;
	/** Two [1, N, 2048] float32 buffers: layer l reads one and assembles its chunks into the other. */
	hidden: { buf: GPUBuffer; tensor: OrtTensor }[];
	buffers: GPUBuffer[];
}

/** Release sessions, each one even if another fails (a lost device makes release throw). */
async function releaseAll(sessions: OrtSession[]) {
	for (const s of sessions) {
		try {
			await s.release();
		} catch (e) {
			console.warn('Releasing an onnxruntime session failed:', e);
		}
	}
}

/** Dispose GPU tensors that onnxruntime allocated (outputs), ignoring nulls and errors. */
function disposeAll(...tensors: (OrtTensor | null | undefined)[]) {
	for (const t of tensors) {
		try {
			t?.dispose();
		} catch {
			/* already gone (lost device) */
		}
	}
}

function b64(s: string): Uint8Array {
	const bin = atob(s);
	const out = new Uint8Array(bin.length);
	for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
	return out;
}

class OnnxBackend implements YuE2Backend {
	readonly id: BackendId = 'onnx-webgpu';
	private ort!: Ort;
	private device: GPUDevice | null = null;
	private ar: ArTower | null = null;
	private nar: NarTower | null = null;
	private vae: { id: DecoderId; stages: OrtSession[]; receptive: number } | null = null;
	private kv: KvCache | null = null;
	private probe: OrtSession | null = null;
	private dummies = new Map<number, [GPUBuffer, GPUBuffer]>();
	private layers = 0;
	private narConst: NarConst | null = null;
	private isLost = false;
	private ctxMode: 'lm' | 'vae' | null = null;

	/** True once onnxruntime's WebGPU device is lost; the session then builds a new backend. */
	get lost(): boolean {
		return this.isLost;
	}

	async init(): Promise<DeviceInfo> {
		if (typeof navigator === 'undefined' || !navigator.gpu) {
			throw new Error('WebGPU is not available in this browser.');
		}
		// dev/bench override: globalThis.__onnxOrtBuild = 'jspi' | 'asyncify'
		const pref = (globalThis as { __onnxOrtBuild?: 'jspi' | 'asyncify' }).__onnxOrtBuild;
		this.ort = await loadOrt(pref ?? 'auto');
		await this.openContext('lm');
		const info = (this.dev as GPUDevice & { adapterInfo?: GPUAdapterInfo }).adapterInfo;
		const limits: Record<string, number> = {};
		for (const k of [
			'maxBufferSize',
			'maxStorageBufferBindingSize',
			'maxComputeWorkgroupStorageSize',
			'maxComputeInvocationsPerWorkgroup'
		] as const) {
			limits[k] = this.dev.limits[k];
		}
		return {
			adapter: info ? `${info.vendor} / ${info.architecture}` : 'webgpu',
			features: [...this.dev.features],
			limits
		};
	}

	/**
	 * onnxruntime's WebGPU context: its device and its buffer cache. The probe session keeps it open
	 * (onnxruntime drops the device when its last session is released, and our buffers, the KV cache,
	 * must live on the device every later session uses). The cache never shrinks while the context
	 * lives: the AR stage's prefill intermediates, the sound tower's, the decoder's tiles (several GB)
	 * would all stay. So when nothing is resident (no tower, no KV cache) and the next load wants
	 * another kind of context, the context is closed and a new one opened, which frees the whole
	 * cache. 'lm': the default bucket cache (fast AR decoding). 'vae': buffers released after each
	 * run, so the decoder's memory is that of one stage of one tile.
	 */
	private async openContext(mode: 'lm' | 'vae') {
		if (this.probe) {
			this.device = null; // the old device's loss (it is being destroyed) is not a failure
			for (const [k, v] of this.dummies.values()) {
				k.destroy();
				v.destroy();
			}
			this.dummies.clear();
			await releaseAll([this.probe]);
			this.probe = null;
		}
		this.probe = await this.ort.InferenceSession.create(b64(PROBE_MODEL), {
			executionProviders: [{ name: 'webgpu', ...epOptions(), ...contextOptions(mode) }],
			extra: sessionExtra()
		});
		const device = await this.ort.env.webgpu.device;
		if (!device) throw new Error('onnxruntime-web could not create a WebGPU device.');
		this.device = device;
		this.ctxMode = mode;
		void device.lost.then((info) => {
			if (this.device !== device) return; // replaced or disposed deliberately
			this.isLost = true;
			console.warn(`The WebGPU device was lost (${info.reason}): ${info.message}`);
		});
	}

	/** Switch to a context of `mode` if nothing lives on the current one (else keep it). */
	private async useContext(mode: 'lm' | 'vae') {
		if (this.ctxMode === mode) return;
		if (this.ar || this.nar || this.vae || this.kv) return;
		await this.openContext(mode);
	}

	private get dev(): GPUDevice {
		if (!this.device) throw new Error('The engine is not initialised.');
		return this.device;
	}

	// ------------------------------------------------------------------ loading

	private variant(model: ModelFamily, weights: string): LmVariant {
		const v = LM_VARIANTS[model]?.[weights];
		if (!v) throw new Error(`No ONNX export of ${model} with weights “${weights}”.`);
		return v;
	}

	private async readFile(
		repo: { repo: string; revision: string },
		path: string,
		size: number,
		onBytes: (n: number) => void,
		signal?: AbortSignal
	): Promise<Uint8Array> {
		const f: HFFile = { repo: repo.repo, revision: repo.revision, path, size };
		try {
			const src = await openSource(hfUrl(f), { size, signal, onProgress: (n) => onBytes(n) });
			// Range reads of at most 64 MB so a local mirror streams with progress
			const out = new Uint8Array(size);
			const step = 64 << 20;
			for (let o = 0; o < size; o += step) {
				signal?.throwIfAborted();
				out.set(await src.read(o, Math.min(step, size - o)), o);
				onBytes(Math.min(size, o + step));
			}
			return out;
		} catch (e) {
			if (signal?.aborted) throw signal.reason;
			throw new Error(
				`Could not read ${f.repo}/${path}: ${e instanceof Error ? e.message : String(e)}`,
				{ cause: e }
			);
		}
	}

	/**
	 * Create one session per graph, in order. On failure or abort the sessions already created are
	 * released before the error (the signal's reason when aborted) propagates.
	 */
	private async loadGraphs(
		repo: { repo: string; revision: string },
		graphs: GraphEntry[],
		what: string,
		onProgress?: ProgressFn,
		ep: Record<string, unknown> = {},
		signal?: AbortSignal
	): Promise<OrtSession[]> {
		const total = graphs.reduce((a, g) => a + g.files.reduce((b, f) => b + f.size, 0), 0);
		let done = 0;
		const out: OrtSession[] = [];
		try {
			for (const g of graphs) {
				signal?.throwIfAborted();
				const [model, data] = g.files;
				const base = done;
				const report = (n: number) =>
					onProgress?.({ label: `${what}: ${g.name}`, loaded: Math.min(total, base + n), total });
				const modelBytes = await this.readFile(repo, model.path, model.size, () => {}, signal);
				let externalData: { path: string; data: Uint8Array }[] | undefined;
				if (data) {
					const bytes = await this.readFile(
						repo,
						data.path,
						data.size,
						(n) => report(model.size + n),
						signal
					);
					externalData = [{ path: data.path.split('/').pop()!, data: bytes }];
				}
				signal?.throwIfAborted();
				onProgress?.({ label: `${what}: uploading ${g.name}`, loaded: base, total });
				const session = await this.ort.InferenceSession.create(modelBytes, {
					executionProviders: [{ name: 'webgpu', ...epOptions(), ...ep }],
					extra: sessionExtra(),
					graphOptimizationLevel: 'all',
					preferredOutputLocation: 'gpu-buffer',
					externalData
				});
				out.push(session);
				done += g.files.reduce((b, f) => b + f.size, 0);
				report(done - base);
			}
			signal?.throwIfAborted();
			return out;
		} catch (e) {
			await releaseAll(out);
			if (signal?.aborted) throw signal.reason;
			throw e;
		}
	}

	async loadAR(model: ModelFamily, weights: string, onProgress?: ProgressFn, signal?: AbortSignal) {
		const key = `${model}/${weights}`;
		if (this.ar?.key === key) return;
		await this.unloadAR();
		await this.useContext('lm');
		const v = this.variant(model, weights);
		this.setLayers(v.layers);
		const repo = ONNX_REPOS[model];
		const graphs = [v.ar.embed, ...v.ar.segments, v.ar.heads.abc, v.ar.heads.semantic];
		const s = await this.loadGraphs(repo, graphs, 'Music tower', onProgress, {}, signal);
		const n = v.ar.segments.length;
		this.ar = {
			key,
			variant: v,
			embed: s[0],
			segments: v.ar.segments.map((g, i) => ({ session: s[1 + i], layers: g.layers! })),
			heads: { abc: s[1 + n], semantic: s[2 + n] },
			headRange: {
				abc: [v.ar.heads.abc.row0!, v.ar.heads.abc.rows!],
				semantic: [v.ar.heads.semantic.row0!, v.ar.heads.semantic.rows!]
			}
		};
	}

	async unloadAR() {
		if (!this.ar) return;
		const a = this.ar;
		this.ar = null;
		await releaseAll([a.embed, ...a.segments.map((x) => x.session), a.heads.abc, a.heads.semantic]);
	}

	async loadNAR(
		model: ModelFamily,
		weights: string,
		onProgress?: ProgressFn,
		signal?: AbortSignal
	) {
		const key = `${model}/${weights}`;
		if (this.nar?.key === key) return;
		await this.unloadNAR();
		await this.useContext('lm');
		const v = this.variant(model, weights);
		this.setLayers(v.layers);
		// fp16 matmuls of the sound tower accumulate in fp32 (dev override: __onnxNarFp32Acc = false)
		const acc = (globalThis as { __onnxNarFp32Acc?: boolean }).__onnxNarFp32Acc ?? true;
		const s = await this.loadGraphs(
			ONNX_REPOS[model],
			[v.nar.input, ...v.nar.kv, ...v.nar.attn],
			'Sound tower',
			onProgress,
			{ ...contextOptions(this.ctxMode ?? 'lm'), enableMatmulFp32Accumulation: acc },
			signal
		);
		const L = v.nar.kv.length;
		this.nar = { key, variant: v, input: s[0], kv: s.slice(1, 1 + L), attn: s.slice(1 + L) };
	}

	async unloadNAR() {
		this.dropNarConst();
		if (!this.nar) return;
		const n = this.nar;
		this.nar = null;
		await releaseAll([n.input, ...n.kv, ...n.attn]);
	}

	async loadVAE(decoder: DecoderId, onProgress?: ProgressFn, signal?: AbortSignal) {
		if (this.vae?.id === decoder) return;
		await this.unloadVAE();
		const d = DECODER_GRAPHS[decoder];
		if (!d) throw new Error(`No ONNX export of the decoder ${decoder}.`);
		await this.useContext('vae');
		const stages = await this.loadGraphs(
			ONNX_REPOS.decoders,
			d.graphs,
			'Decoder',
			onProgress,
			contextOptions(this.ctxMode ?? 'lm'),
			signal
		);
		this.vae = { id: decoder, stages, receptive: d.receptive };
	}

	async unloadVAE() {
		if (!this.vae) return;
		const v = this.vae;
		this.vae = null;
		await releaseAll(v.stages);
	}

	private setLayers(n: number) {
		if (this.kv && this.layers !== n) {
			this.kv.free();
			this.kv = null;
		}
		this.layers = n;
	}

	// ------------------------------------------------------------------ KV cache

	private cache(): KvCache {
		if (!this.kv) {
			if (!this.layers) throw new Error('Load a tower before configuring the KV cache.');
			this.kv = new KvCache(this.dev, this.layers);
		}
		return this.kv;
	}

	async kvConfigure(sets: number, rows: number) {
		this.dropNarConst();
		await this.cache().configure(sets, rows);
	}

	kvLength(set: number): number {
		return this.kv ? this.kv.length(set) : 0;
	}

	kvTrim(set: number, len: number) {
		this.kv?.trim(set, len);
	}

	async kvCopy(src: number, dst: number) {
		this.cache().copy(src, dst);
	}

	async kvFree() {
		this.dropNarConst();
		this.kv?.free();
		this.kv = null;
	}

	/** One tiny [1, 8, 1, 128] K and V per layer and slot, for the slots a call leaves empty. */
	private dummyKV(slot: number, l: number): [GPUBuffer, GPUBuffer] {
		const key = slot * 1000 + l;
		let d = this.dummies.get(key);
		if (!d) {
			const mk = () =>
				this.dev.createBuffer({
					size: 8 * HD * 2,
					usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC
				});
			d = [mk(), mk()];
			this.dummies.set(key, d);
		}
		return d;
	}

	// ------------------------------------------------------------------ AR

	/**
	 * Append tokens to up to SLOTS sets at once and run them causally (each at its own length).
	 * Returns the hidden state [1, T, H] on the GPU and the index of each set's last token in it.
	 */
	private async arRun(calls: { set: number; tokens: Int32Array }[]) {
		const ar = this.ar;
		if (!ar) throw new Error('The music tower is not loaded.');
		const kv = this.kv!;
		const Tn = this.ort.Tensor;
		if (calls.length > SLOTS) throw new Error(`At most ${SLOTS} sequences per AR call.`);
		type Slot = { set: number | null; tokens: Int32Array; len: number };
		const slots: Slot[] = calls.map((c) => ({ set: c.set, tokens: c.tokens, len: kv.len[c.set] }));
		for (const c of slots) {
			if (c.len + c.tokens.length > kv.rows) {
				throw new Error(`KV cache overflow: ${c.len} + ${c.tokens.length} rows > ${kv.rows}.`);
			}
		}
		while (slots.length < SLOTS) slots.push({ set: null, tokens: Int32Array.of(0), len: 0 });
		const T = slots.reduce((a, c) => a + c.tokens.length, 0);
		const ids = new Int32Array(T);
		const positions = new Float64Array(T);
		const last: number[] = [];
		let o = 0;
		for (const c of slots) {
			ids.set(c.tokens, o);
			for (let i = 0; i < c.tokens.length; i++) positions[o + i] = c.len + i;
			o += c.tokens.length;
			last.push(o - 1);
		}
		const { cos, sin } = ropeRows(positions);
		const common: Feeds = {
			position_ids: new Tn(
				'int64',
				BigInt64Array.from({ length: T }, (_, i) => BigInt(i)),
				[1, T]
			),
			cos: new Tn('float32', cos, [T, HD / 2]),
			sin: new Tn('float32', sin, [T, HD / 2]),
			slot_tokens: new Tn(
				'int64',
				BigInt64Array.from(slots, (c) => BigInt(c.tokens.length)),
				[SLOTS]
			)
		};
		slots.forEach((c, i) => {
			const n = c.len + c.tokens.length;
			common[`seqlens_k.${i}`] = new Tn('int32', Int32Array.of(n - 1), [1]);
			common[`total_sequence_length.${i}`] = new Tn('int32', Int32Array.of(n), []);
		});
		const trace = (globalThis as { __onnxTrace?: number[][] }).__onnxTrace;
		const tt = trace ? [performance.now()] : null;
		let hidden: OrtTensor | null = null;
		try {
			hidden = (await ar.embed.run({ ids: new Tn('int32', ids, [1, T]) })).hidden;
			if (tt) await hidden.getData();
			tt?.push(performance.now());
			for (const seg of ar.segments) {
				const feeds: Feeds = { ...common, hidden };
				const fetches: Feeds = {};
				for (let l = seg.layers[0]; l < seg.layers[1]; l++) {
					slots.forEach((c, i) => {
						const [k, v] = c.set === null ? this.dummyKV(i, l) : [kv.K[c.set][l], kv.V[c.set][l]];
						const dims = [1, 8, c.set === null ? 1 : kv.rows, HD];
						feeds[`past_key.${l}.${i}`] = Tn.fromGpuBuffer(k, { dataType: 'float16', dims });
						feeds[`past_value.${l}.${i}`] = Tn.fromGpuBuffer(v, { dataType: 'float16', dims });
						fetches[`present_key.${l}.${i}`] = Tn.fromGpuBuffer(k, { dataType: 'float16', dims });
						fetches[`present_value.${l}.${i}`] = Tn.fromGpuBuffer(v, { dataType: 'float16', dims });
					});
				}
				const out = await seg.session.run(feeds, { hidden_out: null, ...fetches } as never);
				hidden.dispose();
				hidden = out.hidden_out;
				if (tt) await hidden.getData();
				tt?.push(performance.now());
			}
		} catch (e) {
			disposeAll(hidden);
			throw e;
		}
		if (tt) trace!.push(tt.slice(1).map((t, i) => t - tt[i]));
		for (const c of calls) kv.len[c.set] += c.tokens.length;
		return { hidden, last: last.slice(0, calls.length) };
	}

	private async head(
		hidden: OrtTensor,
		last: number[],
		row0: number,
		rows: number
	): Promise<Float32Array> {
		// rows = 0: no logits wanted (backend.ts)
		if (rows === 0) {
			disposeAll(hidden);
			return new Float32Array(0);
		}
		let all: Float32Array;
		const ar = this.ar!;
		const phase = (['semantic', 'abc'] as const).find(
			(p) => row0 >= ar.headRange[p][0] && row0 + rows <= ar.headRange[p][0] + ar.headRange[p][1]
		);
		const [h0, hn] = phase ? ar.headRange[phase] : [0, 0];
		const n = last.length;
		let logits: OrtTensor | null = null;
		try {
			if (!phase) throw new Error(`No LM head covers rows [${row0}, ${row0 + rows}).`);
			const lastT = new this.ort.Tensor(
				'int64',
				BigInt64Array.from(last, (i) => BigInt(i)),
				[n]
			);
			logits = (await ar.heads[phase].run({ hidden, last: lastT })).logits;
			all = (await logits.getData()) as Float32Array;
		} finally {
			disposeAll(hidden, logits);
		}
		if (h0 === row0 && hn === rows) return all;
		const res = new Float32Array(n * rows);
		for (let b = 0; b < n; b++) {
			res.set(all.subarray(b * hn + row0 - h0, b * hn + row0 - h0 + rows), b * rows);
		}
		return res;
	}

	async arForward(
		set: number,
		tokens: Int32Array,
		row0: number,
		rows: number
	): Promise<Float32Array> {
		const kv = this.kv;
		if (!kv) throw new Error('kvConfigure first.');
		kv.check(set);
		if (tokens.length === 0) throw new Error('arForward needs at least one token.');
		// each chunk's hidden state is freed before the next chunk runs; the last one goes to the head
		let r = await this.arRun([{ set, tokens: tokens.subarray(0, PREFILL_CHUNK) }]);
		for (let a = PREFILL_CHUNK; a < tokens.length; a += PREFILL_CHUNK) {
			disposeAll(r.hidden);
			r = await this.arRun([{ set, tokens: tokens.subarray(a, a + PREFILL_CHUNK) }]);
		}
		return this.head(r.hidden, r.last, row0, rows);
	}

	async arForwardBatch(tokens: Int32Array, sets: Int32Array, row0: number, rows: number) {
		const kv = this.kv;
		if (!kv) throw new Error('kvConfigure first.');
		const N = sets.length;
		if (new Set(sets).size !== N) throw new Error('arForwardBatch: a set appears twice.');
		sets.forEach((s) => kv.check(s));
		const out = new Float32Array(N * rows);
		for (let a = 0; a < N; a += SLOTS) {
			const calls = Array.from(sets.subarray(a, a + SLOTS), (set, i) => ({
				set,
				tokens: tokens.subarray(a + i, a + i + 1)
			}));
			const r = await this.arRun(calls);
			out.set(await this.head(r.hidden, r.last, row0, rows), a * rows);
		}
		return out;
	}

	// ------------------------------------------------------------------ NAR

	private dropNarConst() {
		if (!this.narConst) return;
		for (const t of Object.values(this.narConst.tensors)) t.dispose();
		for (const h of this.narConst.hidden) h.tensor.dispose();
		for (const b of this.narConst.buffers) b.destroy();
		this.narConst = null;
	}

	private gpuTensor(data: Float32Array, dims: number[], buffers: GPUBuffer[]): OrtTensor {
		const buf = this.dev.createBuffer({
			size: Math.max(16, data.byteLength),
			usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC
		});
		this.dev.queue.writeBuffer(buf, 0, data);
		buffers.push(buf);
		return this.ort.Tensor.fromGpuBuffer(buf, { dataType: 'float32', dims });
	}

	private narConstants(N: number, arLen: number): NarConst {
		const key = `${N}/${arLen}`;
		if (this.narConst?.key === key) return this.narConst;
		this.dropNarConst();
		const buffers: GPUBuffer[] = [];
		const pos = Float64Array.from({ length: N }, (_, i) => arLen + i);
		const { cos, sin } = ropeRows(pos);
		const tensors: Feeds = {
			pe: this.gpuTensor(framePosEmbed(N), [1, N, H], buffers),
			cos: this.gpuTensor(cos, [N, HD / 2], buffers),
			sin: this.gpuTensor(sin, [N, HD / 2], buffers)
		};
		const hidden = [0, 1].map(() => {
			const buf = this.dev.createBuffer({
				size: N * H * 4,
				usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC
			});
			buffers.push(buf);
			const tensor = this.ort.Tensor.fromGpuBuffer(buf, { dataType: 'float32', dims: [1, N, H] });
			return { buf, tensor };
		});
		this.narConst = { key, tensors, hidden, buffers };
		return this.narConst;
	}

	/** The largest buffer (and storage binding) of the device. */
	private get bufferLimit(): number {
		return Math.min(this.dev.limits.maxBufferSize, this.dev.limits.maxStorageBufferBindingSize);
	}

	/**
	 * One evaluation of the sound tower. Per layer, nar_kv<l> computes the keys and values over the
	 * layer's whole input (the AR cache rows [0, arLen) and the block's own), then nar_attn<l> runs
	 * attention, output projection and MLP once per chunk of query rows (narChunks: its attention
	 * scores fit the device), and each chunk's rows are copied into the next layer's input. The GPU
	 * memory of a run is that of one chunk, whatever the song's length.
	 */
	async narVelocity(x: Float32Array, T: number, arLen: number, set: number, t: number) {
		const nar = this.nar;
		if (!nar) throw new Error('The sound tower is not loaded.');
		const kv = this.kv;
		if (!kv) throw new Error('kvConfigure first.');
		if (arLen > kv.length(set))
			throw new Error(`NAR prefix ${arLen} > cached rows ${kv.length(set)}.`);
		this.narPreflight(T, arLen);
		const N = T + 2;
		const Tn = this.ort.Tensor;
		// dev override: globalThis.__onnxNarChunk caps the query rows of one run
		const maxRows = (globalThis as { __onnxNarChunk?: number }).__onnxNarChunk;
		const { size: C, starts } = narChunks(N, arLen + N, this.bufferLimit, undefined, maxRows);
		const xl = new Float32Array(N * LATENT_DIM);
		xl.set(x.subarray(0, T * LATENT_DIM), LATENT_DIM);
		const c = this.narConstants(N, arLen);
		const i64 = (v: number[], dims: number[]) =>
			new Tn('int64', BigInt64Array.from(v, BigInt), dims);
		const rope = { cos: c.tensors.cos, sin: c.tensors.sin };
		const kvFeeds: Feeds = {
			...rope,
			position_ids: i64(
				Array.from({ length: N }, (_, i) => i),
				[1, N]
			),
			ar_len: i64([arLen], [1])
		};
		const velocity = new Float32Array(N * LATENT_DIM);
		const L = nar.kv.length;
		let input: OrtTensor | null = null; // nar_in's output, layer 0's input (onnxruntime's buffer)
		let key: OrtTensor | null = null;
		let value: OrtTensor | null = null;
		try {
			input = (
				await nar.input.run({
					x: new Tn('float32', xl, [1, N, LATENT_DIM]),
					tfeat: new Tn('float32', timestepFeatures(t), [1, 256]),
					pe: c.tensors.pe
				})
			).hidden;
			let hidden = input;
			for (let l = 0; l < L; l++) {
				const dims = [1, 8, kv.rows, HD];
				({ key, value } = await nar.kv[l].run({
					...kvFeeds,
					hidden,
					[`past_key.${l}`]: Tn.fromGpuBuffer(kv.K[set][l], { dataType: 'float16', dims }),
					[`past_value.${l}`]: Tn.fromGpuBuffer(kv.V[set][l], { dataType: 'float16', dims })
				}));
				const last = l === L - 1;
				const dst = c.hidden[l % 2]; // layer l reads the other one (or nar_in's output)
				for (const s of starts) {
					const out = await nar.attn[l].run({
						...rope,
						hidden,
						key,
						value,
						q_start: i64([s], [1]),
						q_end: i64([s + C], [1]),
						position_ids: i64(
							Array.from({ length: C }, (_, i) => s + i),
							[1, C]
						)
					});
					const o = last ? out.velocity : out.hidden_out;
					try {
						if (last) velocity.set((await o.getData()) as Float32Array, s * LATENT_DIM);
						else {
							// submitted after the run's commands (onnxruntime flushes at the end of a run)
							const enc = this.dev.createCommandEncoder();
							enc.copyBufferToBuffer(o.gpuBuffer, 0, dst.buf, s * H * 4, C * H * 4);
							this.dev.queue.submit([enc.finish()]);
						}
					} finally {
						disposeAll(o);
					}
				}
				disposeAll(key, value, input);
				key = value = input = null;
				hidden = dst.tensor;
			}
			return velocity.slice(LATENT_DIM, (T + 1) * LATENT_DIM);
		} finally {
			disposeAll(input, key, value);
		}
	}

	/**
	 * A safety net, never hit within the sound window: the attention scores are chunked (narChunks),
	 * but a layer's hidden state [N, 2048] float32 and its keys/values [8, arLen + N, 128] float16
	 * still grow with the song. At the window's end (≈ 11,500 frames, 8 minutes, over a 1,500-token
	 * prompt) they are 94 MB and 50 MB, under even WebGPU's default 128 MB binding limit. Past the
	 * device's largest buffer the evaluation would fail deep inside onnxruntime; say so first.
	 */
	private narPreflight(T: number, arLen: number) {
		const lim = this.bufferLimit;
		// in a song the prefix holds the prompt and one music token per frame: it grows with T
		const grows = arLen > T;
		const bytes = (t: number) =>
			Math.max(H * 4 * (t + 2), 8 * HD * 2 * (arLen + (grows ? t - T : 0) + t + 2));
		if (bytes(T) <= lim) return;
		let lo = 0,
			hi = T;
		while (lo < hi) {
			const mid = (lo + hi + 1) >> 1;
			if (bytes(mid) <= lim) lo = mid;
			else hi = mid - 1;
		}
		const mb = (b: number) => Math.ceil(b / 2 ** 20);
		const sec = (f: number) => Math.floor(f / FRAME_RATE);
		throw new Error(
			`This song is too long for the ONNX engine on this GPU: its sound stage needs ${mb(bytes(T))} MB ` +
				`buffers (${T} frames over a ${arLen}-row prefix) and the device allows ${mb(lim)} MB. ` +
				`The longest song that fits is about ${Math.floor(sec(lo) / 60)}:` +
				`${String(sec(lo) % 60).padStart(2, '0')}; the WebGPU · GGUF engine has no such limit.`
		);
	}

	// ------------------------------------------------------------------ VAE

	async vaeDecode(
		latents: Float32Array,
		T: number,
		onProgress?: (done: number, total: number) => void,
		signal?: AbortSignal
	): Promise<Float32Array> {
		const vae = this.vae;
		if (!vae) throw new Error('The decoder is not loaded.');
		const total = T * HOP;
		const audio = new Float32Array(2 * total);
		const coreFrames = (globalThis as { __onnxVaeCore?: number }).__onnxVaeCore ?? VAE_CORE;
		const windows = vaeWindows(T, coreFrames, vae.receptive);
		const Tn = this.ort.Tensor;
		for (let i = 0; i < windows.length; i++) {
			signal?.throwIfAborted();
			const { left, n, start, end } = windows[i];
			// channel-major [1, 64, n]
			const z = new Float32Array(LATENT_DIM * n);
			for (let t = 0; t < n; t++) {
				for (let ch = 0; ch < LATENT_DIM; ch++)
					z[ch * n + t] = latents[(left + t) * LATENT_DIM + ch];
			}
			// the stage graphs in turn, the activations staying on the GPU
			let x: OrtTensor | null = null;
			let y: Float32Array;
			try {
				let input: OrtTensor = new Tn('float32', z, [1, LATENT_DIM, n]);
				for (let si = 0; si < vae.stages.length; si++) {
					const out = await vae.stages[si].run(si === 0 ? { latent: input } : { x: input });
					disposeAll(x);
					x = si === vae.stages.length - 1 ? out.audio : out.y;
					input = x;
				}
				y = (await x!.getData()) as Float32Array; // [1, 2, n*HOP (- 64)]
			} finally {
				disposeAll(x);
			}
			const len = y.length / 2;
			const crop = (start - left) * HOP;
			const core = Math.min(end * HOP, len + left * HOP) - start * HOP;
			for (let ch = 0; ch < 2; ch++) {
				audio.set(y.subarray(ch * len + crop, ch * len + crop + core), ch * total + start * HOP);
			}
			onProgress?.(i + 1, windows.length);
		}
		signal?.throwIfAborted();
		return audio;
	}

	/** Release everything; safe on a lost device (each step is attempted, errors only logged). */
	async dispose() {
		const steps: [string, () => Promise<void>][] = [
			['music tower', () => this.unloadAR()],
			['sound tower', () => this.unloadNAR()],
			['decoder', () => this.unloadVAE()],
			['KV cache', () => this.kvFree()]
		];
		for (const [what, f] of steps) {
			try {
				await f();
			} catch (e) {
				console.warn(`Disposing the ${what} failed:`, e);
			}
		}
		for (const [k, v] of this.dummies.values()) {
			k.destroy();
			v.destroy();
		}
		this.dummies.clear();
		this.device = null;
		if (this.probe) await releaseAll([this.probe]);
		this.probe = null;
		this.ctxMode = null;
	}
}

export async function createBackend(): Promise<YuE2Backend> {
	return new OnnxBackend();
}
