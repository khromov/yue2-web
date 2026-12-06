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
import { getOrt, type Ort, type OrtSession, type OrtTensor } from './ort';

const H = 2048;
const HD = 128;
const ROPE_THETA = 1e6;
/** Prefill chunk: bounds the activations (and attention scores) of one AR call. */
const PREFILL_CHUNK = 512;
/** VAE tile core in latent frames (plus the decoder's receptive field each side). */
const VAE_CORE = 256;

// A 67-byte model (y = x + x) that makes onnxruntime create its WebGPU device in init().
const PROBE_MODEL =
	'CAo6OQoOCgF4CgF4EgF5IgNBZGQSBXByb2JlWg8KAXgSCgoICAESBAoCCAFiDwoBeRIKCggIARIECgIIAUIECgAQFQ==';

type Feeds = Record<string, OrtTensor>;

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
	private ort: Ort = getOrt();
	private device: GPUDevice | null = null;
	private ar: ArTower | null = null;
	private nar: NarTower | null = null;
	private vae: { id: DecoderId; session: OrtSession; receptive: number } | null = null;
	private kv: KvCache | null = null;
	private probe: OrtSession | null = null;
	private layers = 0;
	/** GPU-resident constant inputs of the NAR for the current shape: pe, cos, sin. */
	private narConst: { key: string; tensors: Feeds; buffers: GPUBuffer[] } | null = null;

	async init(): Promise<DeviceInfo> {
		if (typeof navigator === 'undefined' || !navigator.gpu) {
			throw new Error('WebGPU is not available in this browser.');
		}
		// Kept open: onnxruntime drops its WebGPU device when its last session is released, and our
		// buffers (the KV cache) must live on the device every later session uses.
		this.probe = await this.ort.InferenceSession.create(b64(PROBE_MODEL), {
			executionProviders: ['webgpu']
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
		onProgress?: ProgressFn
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
				executionProviders: ['webgpu'],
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
		const s = await this.loadGraphs(ONNX_REPOS[model], v.nar.segments, 'Sound tower', onProgress);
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
		const [session] = await this.loadGraphs(ONNX_REPOS.decoders, [d.graph], 'Decoder', onProgress);
		this.vae = { id: decoder, session, receptive: d.receptive };
	}

	async unloadVAE() {
		if (!this.vae) return;
		const v = this.vae;
		this.vae = null;
		await v.session.release();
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

	private kvFeeds(
		feeds: Feeds,
		fetches: Feeds,
		layers: [number, number],
		B: number,
		present: boolean
	) {
		const kv = this.kv!;
		const dims = [B, 8, kv.rows, HD];
		const T = this.ort.Tensor;
		for (let l = layers[0]; l < layers[1]; l++) {
			feeds[`past_key.${l}`] = T.fromGpuBuffer(kv.K[l], { dataType: 'float16', dims });
			feeds[`past_value.${l}`] = T.fromGpuBuffer(kv.V[l], { dataType: 'float16', dims });
			if (present) {
				fetches[`present_key.${l}`] = T.fromGpuBuffer(kv.K[l], { dataType: 'float16', dims });
				fetches[`present_value.${l}`] = T.fromGpuBuffer(kv.V[l], { dataType: 'float16', dims });
			}
		}
	}

	// ------------------------------------------------------------------ AR

	/**
	 * Run tokens through the AR tower for the sets in regions 0..B-1 (ids[b] goes to region b),
	 * S tokens each, appended at each region's length. Returns the last hidden state (GPU).
	 */
	private async arRun(regionSets: number[], ids: Int32Array, S: number): Promise<OrtTensor> {
		const ar = this.ar;
		if (!ar) throw new Error('The music tower is not loaded.');
		const kv = this.kv!;
		const B = regionSets.length;
		const T = this.ort.Tensor;
		const lens = regionSets.map((s) => kv.len[s]);
		for (const n of lens) {
			if (n + S > kv.rows) throw new Error(`KV cache overflow: ${n} + ${S} rows > ${kv.rows}.`);
		}
		const positions = new Float64Array(B * S);
		const pid = new BigInt64Array(B * S);
		for (let b = 0; b < B; b++) {
			for (let i = 0; i < S; i++) {
				positions[b * S + i] = lens[b] + i;
				pid[b * S + i] = BigInt(b * S + i);
			}
		}
		const { cos, sin } = ropeRows(positions);
		const common: Feeds = {
			position_ids: new T('int64', pid, [B, S]),
			cos: new T('float32', cos, [B * S, HD / 2]),
			sin: new T('float32', sin, [B * S, HD / 2]),
			seqlens_k: new T(
				'int32',
				Int32Array.from(lens, (n) => n + S - 1),
				[B]
			),
			total_sequence_length: new T('int32', Int32Array.of(Math.max(...lens) + S), [])
		};
		let hidden = (await ar.embed.run({ ids: new T('int32', ids, [B, S]) })).hidden;
		for (const seg of ar.segments) {
			const feeds: Feeds = { ...common, hidden };
			const fetches: Feeds = {};
			this.kvFeeds(feeds, fetches, seg.layers, B, true);
			const out = await seg.session.run(feeds, { hidden_out: null, ...fetches } as never);
			hidden.dispose();
			hidden = out.hidden_out;
		}
		regionSets.forEach((s) => (kv.len[s] += S));
		return hidden;
	}

	private async head(
		hidden: OrtTensor,
		B: number,
		row0: number,
		rows: number
	): Promise<Float32Array> {
		const ar = this.ar!;
		const phase = (['semantic', 'abc'] as const).find(
			(p) => row0 >= ar.headRange[p][0] && row0 + rows <= ar.headRange[p][0] + ar.headRange[p][1]
		);
		if (!phase) throw new Error(`No LM head covers rows [${row0}, ${row0 + rows}).`);
		const [h0, hn] = ar.headRange[phase];
		const out = await ar.heads[phase].run({ hidden });
		hidden.dispose();
		const all = (await out.logits.getData()) as Float32Array;
		out.logits.dispose();
		if (h0 === row0 && hn === rows) return all;
		const res = new Float32Array(B * rows);
		for (let b = 0; b < B; b++)
			res.set(all.subarray(b * hn + row0 - h0, b * hn + row0 - h0 + rows), b * rows);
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
		if (tokens.length === 0) throw new Error('arForward needs at least one token.');
		kv.place(set, 0);
		let hidden: OrtTensor | null = null;
		for (let a = 0; a < tokens.length; a += PREFILL_CHUNK) {
			const chunk = tokens.subarray(a, Math.min(tokens.length, a + PREFILL_CHUNK));
			hidden?.dispose();
			hidden = await this.arRun([set], chunk, chunk.length);
		}
		return this.head(hidden!, 1, row0, rows);
	}

	async arForwardBatch(tokens: Int32Array, sets: Int32Array, row0: number, rows: number) {
		const kv = this.kv;
		if (!kv) throw new Error('kvConfigure first.');
		const N = sets.length;
		if (new Set(sets).size !== N) throw new Error('arForwardBatch: a set appears twice.');
		// the sets must occupy regions 0..N-1, in any order
		for (let k = 0; k < N; k++) {
			if (kv.phys[sets[k]] >= N) kv.place(sets[k], this.freeRegion(sets, N));
		}
		const regionSets = new Array<number>(N);
		const ids = new Int32Array(N);
		const where = new Array<number>(N);
		for (let k = 0; k < N; k++) {
			const r = kv.phys[sets[k]];
			regionSets[r] = sets[k];
			ids[r] = tokens[k];
			where[k] = r;
		}
		const hidden = await this.arRun(regionSets, ids, 1);
		const byRegion = await this.head(hidden, N, row0, rows);
		const out = new Float32Array(N * rows);
		for (let k = 0; k < N; k++)
			out.set(byRegion.subarray(where[k] * rows, (where[k] + 1) * rows), k * rows);
		return out;
	}

	/** A region < N not used by any of `sets`. */
	private freeRegion(sets: Int32Array, N: number): number {
		const kv = this.kv!;
		const used = new Set(Array.from(sets, (s) => kv.phys[s]));
		for (let r = 0; r < N; r++) if (!used.has(r)) return r;
		throw new Error('no free region');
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
		kv.place(set, 0);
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
			this.kvFeeds(feeds, {}, seg.layers, 1, false);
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
		const tiles = Math.max(1, Math.ceil(T / VAE_CORE));
		const Tn = this.ort.Tensor;
		for (let i = 0; i < tiles; i++) {
			const start = i * VAE_CORE;
			const end = Math.min(T, start + VAE_CORE);
			const left = Math.max(0, start - halo);
			const right = Math.min(T, end + halo);
			const n = right - left;
			// channel-major [1, 64, n]
			const z = new Float32Array(LATENT_DIM * n);
			for (let t = 0; t < n; t++) {
				for (let ch = 0; ch < LATENT_DIM; ch++)
					z[ch * n + t] = latents[(left + t) * LATENT_DIM + ch];
			}
			const out = await vae.session.run({ latent: new Tn('float32', z, [1, LATENT_DIM, n]) });
			const y = (await out.audio.getData()) as Float32Array; // [1, 2, n*HOP - 64]
			out.audio.dispose();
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
		await this.probe?.release();
		this.probe = null;
		this.device = null;
	}
}

export async function createBackend(): Promise<YuE2Backend> {
	return new OnnxBackend();
}
