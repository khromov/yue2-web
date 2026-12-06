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
import { HOP, LATENT_DIM } from '../../yue2/constants';
import { hfUrl, type HFFile } from '../../yue2/models';
import { openSource } from '../../yue2/storage';
import { DECODER_GRAPHS, LM_VARIANTS, type GraphEntry, type LmVariant } from './catalog';
import { ONNX_REPOS } from './descriptor';
import { KvCache } from './kv';
import { loadOrt, type Ort, type OrtSession, type OrtTensor } from './ort';

const H = 2048;
const HD = 128;
const ROPE_THETA = 1e6;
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
	segments: Segment[];
}

function b64(s: string): Uint8Array {
	const bin = atob(s);
	const out = new Uint8Array(bin.length);
	for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
	return out;
}

/** cos/sin rows [n, 64] for positions p0 .. p0+n-1 (computed in float64, as the reference). */
function ropeRows(positions: ArrayLike<number>) {
	const n = positions.length;
	const half = HD / 2;
	const cos = new Float32Array(n * half);
	const sin = new Float32Array(n * half);
	const inv = new Float64Array(half);
	for (let i = 0; i < half; i++) inv[i] = 1 / Math.pow(ROPE_THETA, (2 * i) / HD);
	for (let r = 0; r < n; r++) {
		const p = positions[r];
		for (let i = 0; i < half; i++) {
			const a = p * inv[i];
			cos[r * half + i] = Math.cos(a);
			sin[r * half + i] = Math.sin(a);
		}
	}
	return { cos, sin };
}

const f32 = Math.fround;

/** TimestepEmbedder features (cosine half first), float32 arithmetic as torch does it. */
export function timestepFeatures(t: number): Float32Array {
	const half = 128;
	const out = new Float32Array(2 * half);
	const c = f32(-Math.log(10000));
	for (let i = 0; i < half; i++) {
		const freq = f32(Math.exp(f32(f32(c * i) / half)));
		const a = f32(f32(t) * freq);
		out[i] = Math.cos(a);
		out[half + i] = Math.sin(a);
	}
	return out;
}

/** AudioPositionEmbedding rows 0..n-1 [n, 2048]: sin on even channels, cos on odd ones. */
export function framePosEmbed(n: number): Float32Array {
	const out = new Float32Array(n * H);
	const c = f32(-Math.log(10000) / H);
	const div = new Float32Array(H / 2);
	for (let i = 0; i < H / 2; i++) div[i] = f32(Math.exp(f32(2 * i * c)));
	for (let p = 0; p < n; p++) {
		for (let i = 0; i < H / 2; i++) {
			const a = f32(p * div[i]);
			out[p * H + 2 * i] = Math.sin(a);
			out[p * H + 2 * i + 1] = Math.cos(a);
		}
	}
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
	/** GPU-resident constant inputs of the NAR for the current shape: pe, cos, sin. */
	private narConst: { key: string; tensors: Feeds; buffers: GPUBuffer[] } | null = null;

	async init(): Promise<DeviceInfo> {
		if (typeof navigator === 'undefined' || !navigator.gpu) {
			throw new Error('WebGPU is not available in this browser.');
		}
		// dev/bench override: globalThis.__onnxOrtBuild = 'jspi' | 'asyncify'
		const pref = (globalThis as { __onnxOrtBuild?: 'jspi' | 'asyncify' }).__onnxOrtBuild;
		this.ort = await loadOrt(pref ?? 'auto');
		// Kept open: onnxruntime drops its WebGPU device when its last session is released, and our
		// buffers (the KV cache) must live on the device every later session uses.
		this.probe = await this.ort.InferenceSession.create(b64(PROBE_MODEL), {
			executionProviders: [{ name: 'webgpu', ...epOptions() }]
		});
		this.device = (await this.ort.env.webgpu.device) as GPUDevice;
		if (!this.device) throw new Error('onnxruntime-web could not create a WebGPU device.');
		const info = (this.device as GPUDevice & { adapterInfo?: GPUAdapterInfo }).adapterInfo;
		const limits: Record<string, number> = {};
		for (const k of [
			'maxBufferSize',
			'maxStorageBufferBindingSize',
			'maxComputeWorkgroupStorageSize',
			'maxComputeInvocationsPerWorkgroup'
		] as const) {
			limits[k] = this.device.limits[k];
		}
		return {
			adapter: info ? `${info.vendor} / ${info.architecture}` : 'webgpu',
			features: [...this.device.features],
			limits
		};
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
		onBytes: (n: number) => void
	): Promise<Uint8Array> {
		const f: HFFile = { repo: repo.repo, revision: repo.revision, path, size };
		const src = await openSource(hfUrl(f), { size, onProgress: (n) => onBytes(n) });
		// Range reads of at most 64 MB so a local mirror streams with progress
		const out = new Uint8Array(size);
		const step = 64 << 20;
		for (let o = 0; o < size; o += step) {
			out.set(await src.read(o, Math.min(step, size - o)), o);
			onBytes(Math.min(size, o + step));
		}
		return out;
	}

	private async loadGraphs(
		repo: { repo: string; revision: string },
		graphs: GraphEntry[],
		what: string,
		onProgress?: ProgressFn,
		ep: Record<string, unknown> = {}
	): Promise<OrtSession[]> {
		const total = graphs.reduce((a, g) => a + g.files.reduce((b, f) => b + f.size, 0), 0);
		let done = 0;
		const out: OrtSession[] = [];
		for (const g of graphs) {
			const [model, data] = g.files;
			const base = done;
			const report = (n: number) =>
				onProgress?.({ label: `${what}: ${g.name}`, loaded: Math.min(total, base + n), total });
			const modelBytes = await this.readFile(repo, model.path, model.size, () => {});
			let externalData: { path: string; data: Uint8Array }[] | undefined;
			if (data) {
				const bytes = await this.readFile(repo, data.path, data.size, (n) =>
					report(model.size + n)
				);
				externalData = [{ path: data.path.split('/').pop()!, data: bytes }];
			}
			onProgress?.({ label: `${what}: uploading ${g.name}`, loaded: base, total });
			const session = await this.ort.InferenceSession.create(modelBytes, {
				executionProviders: [{ name: 'webgpu', ...epOptions(), ...ep }],
				graphOptimizationLevel: 'all',
				preferredOutputLocation: 'gpu-buffer',
				externalData
			});
			out.push(session);
			done += g.files.reduce((b, f) => b + f.size, 0);
			report(done - base);
		}
		return out;
	}

	async loadAR(model: ModelFamily, weights: string, onProgress?: ProgressFn) {
		const key = `${model}/${weights}`;
		if (this.ar?.key === key) return;
		await this.unloadAR();
		const v = this.variant(model, weights);
		this.setLayers(v.layers);
		const repo = ONNX_REPOS[model];
		const graphs = [v.ar.embed, ...v.ar.segments, v.ar.heads.abc, v.ar.heads.semantic];
		const s = await this.loadGraphs(repo, graphs, 'Music tower', onProgress);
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
		for (const s of [a.embed, ...a.segments.map((x) => x.session), a.heads.abc, a.heads.semantic]) {
			await s.release();
		}
	}

	async loadNAR(model: ModelFamily, weights: string, onProgress?: ProgressFn) {
		const key = `${model}/${weights}`;
		if (this.nar?.key === key) return;
		await this.unloadNAR();
		const v = this.variant(model, weights);
		this.setLayers(v.layers);
		// fp16 matmuls of the sound tower accumulate in fp32 (dev override: __onnxNarFp32Acc = false)
		const acc = (globalThis as { __onnxNarFp32Acc?: boolean }).__onnxNarFp32Acc ?? true;
		const s = await this.loadGraphs(ONNX_REPOS[model], v.nar.segments, 'Sound tower', onProgress, {
			enableMatmulFp32Accumulation: acc
		});
		this.nar = {
			key,
			variant: v,
			segments: v.nar.segments.map((g, i) => ({ session: s[i], layers: g.layers! }))
		};
	}

	async unloadNAR() {
		this.dropNarConst();
		if (!this.nar) return;
		const n = this.nar;
		this.nar = null;
		for (const s of n.segments) await s.session.release();
	}

	async loadVAE(decoder: DecoderId, onProgress?: ProgressFn) {
		if (this.vae?.id === decoder) return;
		await this.unloadVAE();
		const d = DECODER_GRAPHS[decoder];
		if (!d) throw new Error(`No ONNX export of the decoder ${decoder}.`);
		const stages = await this.loadGraphs(ONNX_REPOS.decoders, d.graphs, 'Decoder', onProgress);
		this.vae = { id: decoder, stages, receptive: d.receptive };
	}

	async unloadVAE() {
		if (!this.vae) return;
		const v = this.vae;
		this.vae = null;
		for (const s of v.stages) await s.release();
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
		this.cache().configure(sets, rows);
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
		const slots = calls.map((c) => ({
			set: c.set as number | null,
			tokens: c.tokens,
			len: kv.len[c.set]
		}));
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
		let hidden = (await ar.embed.run({ ids: new Tn('int32', ids, [1, T]) })).hidden;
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
		const ar = this.ar!;
		const phase = (['semantic', 'abc'] as const).find(
			(p) => row0 >= ar.headRange[p][0] && row0 + rows <= ar.headRange[p][0] + ar.headRange[p][1]
		);
		if (!phase) throw new Error(`No LM head covers rows [${row0}, ${row0 + rows}).`);
		const [h0, hn] = ar.headRange[phase];
		const n = last.length;
		const lastT = new this.ort.Tensor(
			'int64',
			BigInt64Array.from(last, (i) => BigInt(i)),
			[n]
		);
		const out = await ar.heads[phase].run({ hidden, last: lastT });
		hidden.dispose();
		const all = (await out.logits.getData()) as Float32Array;
		out.logits.dispose();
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
		let r: { hidden: OrtTensor; last: number[] } | null = null;
		for (let a = 0; a < tokens.length; a += PREFILL_CHUNK) {
			r?.hidden.dispose();
			r = await this.arRun([{ set, tokens: tokens.subarray(a, a + PREFILL_CHUNK) }]);
		}
		return this.head(r!.hidden, r!.last, row0, rows);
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

	private narConstants(N: number, arLen: number): Feeds {
		const key = `${N}/${arLen}`;
		if (this.narConst?.key === key) return this.narConst.tensors;
		this.dropNarConst();
		const buffers: GPUBuffer[] = [];
		const pos = Float64Array.from({ length: N }, (_, i) => arLen + i);
		const { cos, sin } = ropeRows(pos);
		const tensors: Feeds = {
			pe: this.gpuTensor(framePosEmbed(N), [1, N, H], buffers),
			cos: this.gpuTensor(cos, [N, HD / 2], buffers),
			sin: this.gpuTensor(sin, [N, HD / 2], buffers)
		};
		this.narConst = { key, tensors, buffers };
		return tensors;
	}

	async narVelocity(x: Float32Array, T: number, arLen: number, set: number, t: number) {
		const nar = this.nar;
		if (!nar) throw new Error('The sound tower is not loaded.');
		const kv = this.kv;
		if (!kv) throw new Error('kvConfigure first.');
		if (arLen > kv.length(set))
			throw new Error(`NAR prefix ${arLen} > cached rows ${kv.length(set)}.`);
		const N = T + 2;
		const Tn = this.ort.Tensor;
		const xl = new Float32Array(N * LATENT_DIM);
		xl.set(x.subarray(0, T * LATENT_DIM), LATENT_DIM);
		const c = this.narConstants(N, arLen);
		const pid = BigInt64Array.from({ length: N }, (_, i) => BigInt(i));
		const common: Feeds = {
			position_ids: new Tn('int64', pid, [1, N]),
			cos: c.cos,
			sin: c.sin,
			ar_len: new Tn('int64', BigInt64Array.of(BigInt(arLen)), [1])
		};
		let hidden: OrtTensor | null = null;
		let velocity: OrtTensor | null = null;
		for (let i = 0; i < nar.segments.length; i++) {
			const seg = nar.segments[i];
			const feeds: Feeds = { ...common };
			if (i === 0) {
				feeds.x = new Tn('float32', xl, [1, N, LATENT_DIM]);
				feeds.tfeat = new Tn('float32', timestepFeatures(t), [1, 256]);
				feeds.pe = c.pe;
			} else feeds.hidden = hidden!;
			for (let l = seg.layers[0]; l < seg.layers[1]; l++) {
				const dims = [1, 8, kv.rows, HD];
				feeds[`past_key.${l}`] = Tn.fromGpuBuffer(kv.K[set][l], { dataType: 'float16', dims });
				feeds[`past_value.${l}`] = Tn.fromGpuBuffer(kv.V[set][l], { dataType: 'float16', dims });
			}
			const out = await seg.session.run(feeds);
			hidden?.dispose();
			if (i === nar.segments.length - 1) velocity = out.velocity;
			else hidden = out.hidden_out;
		}
		const v = (await velocity!.getData()) as Float32Array;
		velocity!.dispose();
		return v.slice(LATENT_DIM, (T + 1) * LATENT_DIM);
	}

	// ------------------------------------------------------------------ VAE

	async vaeDecode(
		latents: Float32Array,
		T: number,
		onProgress?: (done: number, total: number) => void
	): Promise<Float32Array> {
		const vae = this.vae;
		if (!vae) throw new Error('The decoder is not loaded.');
		const total = T * HOP;
		const audio = new Float32Array(2 * total);
		const halo = vae.receptive;
		const coreFrames = (globalThis as { __onnxVaeCore?: number }).__onnxVaeCore ?? VAE_CORE;
		const tiles = Math.max(1, Math.ceil(T / coreFrames));
		const Tn = this.ort.Tensor;
		for (let i = 0; i < tiles; i++) {
			const start = i * coreFrames;
			const end = Math.min(T, start + coreFrames);
			const left = Math.max(0, start - halo);
			const right = Math.min(T, end + halo);
			const n = right - left;
			// channel-major [1, 64, n]
			const z = new Float32Array(LATENT_DIM * n);
			for (let t = 0; t < n; t++) {
				for (let ch = 0; ch < LATENT_DIM; ch++)
					z[ch * n + t] = latents[(left + t) * LATENT_DIM + ch];
			}
			// the stage graphs in turn, the activations staying on the GPU
			let x: OrtTensor = new Tn('float32', z, [1, LATENT_DIM, n]);
			for (let si = 0; si < vae.stages.length; si++) {
				const out = await vae.stages[si].run(si === 0 ? { latent: x } : { x });
				x.dispose();
				x = si === vae.stages.length - 1 ? out.audio : out.y;
			}
			const y = (await x.getData()) as Float32Array; // [1, 2, n*HOP (- 64)]
			x.dispose();
			const len = y.length / 2;
			const crop = (start - left) * HOP;
			const core = Math.min(end * HOP, len + left * HOP) - start * HOP;
			for (let ch = 0; ch < 2; ch++) {
				audio.set(y.subarray(ch * len + crop, ch * len + crop + core), ch * total + start * HOP);
			}
			onProgress?.(i + 1, tiles);
		}
		return audio;
	}

	async dispose() {
		await this.unloadAR();
		await this.unloadNAR();
		await this.unloadVAE();
		await this.kvFree();
		for (const [k, v] of this.dummies.values()) {
			k.destroy();
			v.destroy();
		}
		this.dummies.clear();
		await this.probe?.release();
		this.probe = null;
		this.device = null;
	}
}

export async function createBackend(): Promise<YuE2Backend> {
	return new OnnxBackend();
}
