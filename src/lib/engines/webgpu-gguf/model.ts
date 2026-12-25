// The YuE2 backbone on WebGPU: weights of the AR ("music") and NAR ("sound") towers, the KV cache
// shared by both, and their forward passes. See docs/ENGINE_CONTRACT.md for the math.

import { ALL_FAST, fastProfile, type FastProfile } from './fastprofile';
import type { KernelKind, KernelReport } from '../../yue2/backend';
import type { GGUFFile } from './gguf';
import { metaString } from './gguf';
import { Gpu, p, type Graph } from './gpu';
import {
	ADD_ROWS,
	ATTN_COMBINE,
	ATTN_DECODE,
	ATTN_DECODE_SG,
	DECODE_CHUNK,
	ATTN_FLASH,
	ATTN_FLASH_F16,
	ATTN_FLASH_F16_64,
	ATTN_FLASH_SG2,
	ATTN_FLASH_SG2_PROBE,
	ATTN_FLASH_SG64,
	ATTN_FLASH_SG64_COUNT,
	CONV_SHAPE,
	CONV_SMALL,
	convKernel,
	GEMM_FAST,
	GEMM_SHAPE,
	WG_BYTES,
	gemmBytes,
	GEMV_TUNE,
	GEMV_XS_MAX,
	type GemvMode,
	type GemmShape,
	QKNORM_ROPE,
	RMSNORM,
	SILU,
	SWIGLU,
	Q_HALF,
	embedKernel,
	gemmKernel,
	gemmHalfBytes,
	gemmHalfKernel,
	GEMV_FAST_MAX,
	gemvFastKernel,
	gemvFastRows,
	gemvKernel,
	type WFormat
} from './kernels';
import { WeightLoader, freeWeight, type QWeight } from './weights';

export interface LMConfig {
	layers: number;
	hidden: number;
	ffn: number;
	heads: number;
	kvHeads: number;
	headDim: number;
	vocab: number;
	ropeTheta: number;
	eps: number;
	latentDim: number;
}

export function readConfig(f: GGUFFile): LMConfig {
	const json = metaString(f, 'yue2.config_json');
	const c = json ? (JSON.parse(json) as Record<string, number>) : {};
	const cfg: LMConfig = {
		layers: c.num_hidden_layers ?? Number(f.metadata.get('yue2.block_count') ?? 28),
		hidden: c.hidden_size ?? 2048,
		ffn: c.intermediate_size ?? 6144,
		heads: c.num_attention_heads ?? 16,
		kvHeads: c.num_key_value_heads ?? 8,
		headDim: c.head_dim ?? 128,
		vocab: c.vocab_size ?? 184704,
		ropeTheta: c.rope_theta ?? 1e6,
		eps: c.rms_norm_eps ?? 1e-6,
		latentDim: c.latent_dim ?? 64
	};
	if (
		cfg.hidden !== 2048 ||
		cfg.heads !== 16 ||
		cfg.kvHeads !== 8 ||
		cfg.headDim !== 128 ||
		cfg.ffn !== 6144 ||
		cfg.latentDim !== 64
	)
		throw new Error(
			`Unsupported YuE2 shape ${JSON.stringify(cfg)}: the kernels assume the YuE2 backbone.`
		);
	return cfg;
}

export interface Layer {
	inNorm: GPUBuffer;
	postNorm: GPUBuffer;
	qkv: QWeight;
	qNorm: GPUBuffer;
	kNorm: GPUBuffer;
	o: QWeight;
	gateUp: QWeight;
	down: QWeight;
}

export interface ARWeights {
	embed: QWeight;
	head: QWeight;
	norm: GPUBuffer;
	layers: Layer[];
}

export interface NARWeights {
	layers: Layer[];
	norm: GPUBuffer;
	vae2llm: QWeight;
	vae2llmB: GPUBuffer;
	llm2vae: QWeight;
	llm2vaeB: GPUBuffer;
	t0: QWeight;
	t0B: GPUBuffer;
	t1: QWeight;
	t1B: GPUBuffer;
}

function layerNames(l: number, nar: boolean) {
	const pre = `model.layers.${l}.`;
	const a = nar ? 'nar_self_attn.' : 'self_attn.';
	const m = nar ? 'nar_mlp.' : 'mlp.';
	return {
		inNorm: pre + (nar ? 'nar_input_layernorm.weight' : 'input_layernorm.weight'),
		postNorm: pre + (nar ? 'nar_pre_mlp_layernorm.weight' : 'post_attention_layernorm.weight'),
		q: pre + a + 'q_proj.weight',
		k: pre + a + 'k_proj.weight',
		v: pre + a + 'v_proj.weight',
		o: pre + a + 'o_proj.weight',
		qNorm: pre + a + 'q_norm.weight',
		kNorm: pre + a + 'k_norm.weight',
		gate: pre + m + 'gate_proj.weight',
		up: pre + m + 'up_proj.weight',
		down: pre + m + 'down_proj.weight'
	};
}

async function loadLayer(ld: WeightLoader, l: number, nar: boolean): Promise<Layer> {
	const n = layerNames(l, nar);
	const tag = `${nar ? 'nar' : 'ar'}${l}`;
	return {
		inNorm: await ld.vector(n.inNorm),
		postNorm: await ld.vector(n.postNorm),
		qkv: await ld.matrix([n.q, n.k, n.v], `${tag}.qkv`),
		qNorm: await ld.vector(n.qNorm),
		kNorm: await ld.vector(n.kNorm),
		o: await ld.matrix([n.o], `${tag}.o`),
		gateUp: await ld.matrix([n.gate, n.up], `${tag}.gate_up`),
		down: await ld.matrix([n.down], `${tag}.down`)
	};
}

function layerTensorNames(l: number, nar: boolean) {
	return Object.values(layerNames(l, nar));
}

export async function loadARWeights(ld: WeightLoader, cfg: LMConfig): Promise<ARWeights> {
	const names = ['model.embed_tokens.weight', 'lm_head.weight', 'model.norm.weight'];
	for (let l = 0; l < cfg.layers; l++) names.push(...layerTensorNames(l, false));
	ld.plan(names);
	const embed = await ld.matrix(['model.embed_tokens.weight'], 'embed');
	const layers: Layer[] = [];
	for (let l = 0; l < cfg.layers; l++) layers.push(await loadLayer(ld, l, false));
	const norm = await ld.vector('model.norm.weight');
	const head = await ld.matrix(['lm_head.weight'], 'lm_head');
	return { embed, head, norm, layers };
}

export async function loadNARWeights(ld: WeightLoader, cfg: LMConfig): Promise<NARWeights> {
	const extra = [
		'model.norm.weight',
		'vae2llm.weight',
		'vae2llm.bias',
		'llm2vae.weight',
		'llm2vae.bias',
		'time_embedder.mlp.0.weight',
		'time_embedder.mlp.0.bias',
		'time_embedder.mlp.2.weight',
		'time_embedder.mlp.2.bias'
	];
	const names = [...extra];
	for (let l = 0; l < cfg.layers; l++) names.push(...layerTensorNames(l, true));
	ld.plan(names);
	const layers: Layer[] = [];
	for (let l = 0; l < cfg.layers; l++) layers.push(await loadLayer(ld, l, true));
	return {
		layers,
		norm: await ld.vector('model.norm.weight'),
		vae2llm: await ld.matrix(['vae2llm.weight'], 'vae2llm'),
		vae2llmB: await ld.vector('vae2llm.bias'),
		llm2vae: await ld.matrix(['llm2vae.weight'], 'llm2vae'),
		llm2vaeB: await ld.vector('llm2vae.bias'),
		t0: await ld.matrix(['time_embedder.mlp.0.weight'], 't0'),
		t0B: await ld.vector('time_embedder.mlp.0.bias'),
		t1: await ld.matrix(['time_embedder.mlp.2.weight'], 't1'),
		t1B: await ld.vector('time_embedder.mlp.2.bias')
	};
}

function freeLayer(gpu: Gpu, l: Layer) {
	for (const b of [l.inNorm, l.postNorm, l.qNorm, l.kNorm]) gpu.free(b);
	for (const w of [l.qkv, l.o, l.gateUp, l.down]) freeWeight(gpu, w);
}

export function freeAR(gpu: Gpu, w: ARWeights) {
	freeWeight(gpu, w.embed);
	freeWeight(gpu, w.head);
	gpu.free(w.norm);
	w.layers.forEach((l) => freeLayer(gpu, l));
}

export function freeNAR(gpu: Gpu, w: NARWeights) {
	w.layers.forEach((l) => freeLayer(gpu, l));
	for (const b of [w.norm, w.vae2llmB, w.llm2vaeB, w.t0B, w.t1B]) gpu.free(b);
	for (const m of [w.vae2llm, w.llm2vae, w.t0, w.t1]) freeWeight(gpu, m);
}

// ---------------------------------------------------------------------------------- KV cache

const ROW_BYTES = 8 * 128 * 2; // one row of one layer's K (or V) for all 8 kv heads, f16
const HEAD_ROW = 128 * 2;

/**
 * Per layer one K and one V buffer laid out [set][kv head][row][128] in f16 (head-major, so a
 * head's keys are contiguous for attention).
 */
export class KvCache {
	sets = 0;
	rows = 0;
	layers = 0;
	lens: number[] = [];
	k: GPUBuffer[] = [];
	v: GPUBuffer[] = [];
	/** Bumped whenever the K / V buffers are replaced or freed (decode recordings bind them). */
	gen = 0;
	private gpu: Gpu;
	constructor(gpu: Gpu) {
		this.gpu = gpu;
	}

	get allocated() {
		return this.k.length > 0;
	}

	bytes(sets = this.sets, rows = this.rows, layers = this.layers) {
		return 2 * layers * sets * rows * ROW_BYTES;
	}

	/**
	 * Resize to sets x rows; every set below min(old, new) keeps its rows (beyond the new capacity
	 * dropped). layers = 0 keeps the current count; with no count known yet only the shape is
	 * recorded (allocated by ensure() once a tower tells it). Atomic: validate, allocate the whole
	 * new cache, copy, then commit; on any failure the new buffers are freed and the old cache and
	 * its lengths stay exactly as they were.
	 */
	async configure(sets: number, rows: number, layers: number) {
		if (!(Number.isInteger(sets) && sets >= 1 && Number.isInteger(rows) && rows >= 1))
			throw new Error(`KV cache: invalid shape ${sets} sets x ${rows} rows`);
		const L = layers || this.layers;
		// another layer count is another model: its rows mean nothing to this one
		const keepRows = !this.allocated || L === this.layers;
		const lens = Array.from({ length: sets }, (_, s) =>
			keepRows ? Math.min(this.lens[s] ?? 0, rows) : 0
		);
		if (!L) {
			this.sets = sets;
			this.rows = rows;
			this.lens = lens;
			return;
		}
		if (this.allocated && keepRows && sets === this.sets && rows === this.rows) return;
		const size = sets * rows * ROW_BYTES;
		if (size > this.gpu.maxBinding)
			throw new Error(
				`The KV cache layer (${(size / 2 ** 20).toFixed(0)} MiB for ${sets} x ${rows} rows) exceeds this GPU's buffer binding limit of ${(this.gpu.maxBinding / 2 ** 20).toFixed(0)} MiB: use a shorter song or fewer guidance streams.`
			);
		const nk: GPUBuffer[] = [];
		const nv: GPUBuffer[] = [];
		try {
			await this.gpu.scoped('Allocating the KV cache', () => {
				for (let l = 0; l < L; l++) {
					nk.push(this.gpu.buffer(size, `kvk${l}`));
					nv.push(this.gpu.buffer(size, `kvv${l}`));
				}
			});
			if (this.allocated && keepRows) {
				const keep = Math.min(this.sets, sets);
				for (let l = 0; l < L; l++)
					for (const [old, nb] of [
						[this.k[l], nk[l]],
						[this.v[l], nv[l]]
					]) {
						for (let s = 0; s < keep; s++) {
							const n = lens[s];
							if (!n) continue;
							for (let h = 0; h < 8; h++)
								this.gpu.copy(
									old,
									(s * 8 + h) * this.rows * HEAD_ROW,
									nb,
									(s * 8 + h) * rows * HEAD_ROW,
									n * HEAD_ROW
								);
						}
						// paced (Gpu.paced): a layer's K or V at a time
						await this.gpu.pace();
					}
				await this.gpu.sync();
			}
		} catch (e) {
			this.gpu.discard();
			for (const b of [...nk, ...nv]) this.gpu.free(b);
			throw e;
		}
		const old = [...this.k, ...this.v];
		this.k = nk;
		this.v = nv;
		this.gen++;
		this.sets = sets;
		this.rows = rows;
		this.layers = L;
		this.lens = lens;
		for (const b of old) this.gpu.free(b);
	}

	/** Allocate the configured shape once the layer count is known (a no-op when it is). */
	async ensure(layers: number) {
		if (this.allocated && this.layers === layers) return;
		if (!this.sets || !this.rows) throw new Error('kvConfigure was not called');
		await this.configure(this.sets, this.rows, layers);
	}

	/** Row offset (in head rows) of a set's first head: Info base for the kernels. */
	base(set: number) {
		return set * 8 * this.rows;
	}

	async copySet(src: number, dst: number) {
		const size = 8 * this.rows * HEAD_ROW;
		// copyBufferToBuffer may not use one buffer as both source and destination: bounce
		const tmp = await this.gpu.scoped('Copying a KV set', () => this.gpu.buffer(size, 'kv.copy'));
		try {
			for (let l = 0; l < this.k.length; l++) {
				for (const b of [this.k[l], this.v[l]]) {
					this.gpu.copy(b, src * size, tmp, 0, size);
					this.gpu.copy(tmp, 0, b, dst * size, size);
				}
				// paced (Gpu.paced): a layer's copies at a time
				await this.gpu.pace();
			}
			await this.gpu.sync();
		} catch (e) {
			this.gpu.discard();
			throw e;
		} finally {
			this.gpu.free(tmp);
		}
		this.lens[dst] = this.lens[src];
	}

	free() {
		this.gen++;
		for (const b of [...this.k, ...this.v]) this.gpu.free(b);
		this.k = [];
		this.v = [];
	}

	reset() {
		this.free();
		this.sets = 0;
		this.rows = 0;
		this.lens = [];
	}
}

// ---------------------------------------------------------------------------------- forward

/** cos/sin of NEOX RoPE for each position: [pos][64][cos, sin], computed in float64. */
export function ropeTable(positions: ArrayLike<number>, theta: number): Float32Array {
	const out = new Float32Array(positions.length * 128);
	const inv = new Float64Array(64);
	for (let i = 0; i < 64; i++) inv[i] = Math.pow(theta, (-2 * i) / 128);
	for (let k = 0; k < positions.length; k++) {
		const pos = positions[k];
		for (let i = 0; i < 64; i++) {
			const a = pos * inv[i];
			out[k * 128 + 2 * i] = Math.cos(a);
			out[k * 128 + 2 * i + 1] = Math.sin(a);
		}
	}
	return out;
}

/** Sinusoidal frame embedding of the NAR block (nar_pos_features), float32 like yue2.cpp. */
export function posTable(N: number, H: number): Float32Array {
	const out = new Float32Array(N * H);
	const c = Math.fround(-Math.log(10000) / H);
	const div = new Float32Array(H / 2);
	for (let i = 0; i < H / 2; i++) div[i] = Math.fround(Math.exp(Math.fround(2 * i * c)));
	for (let q = 0; q < N; q++) {
		for (let i = 0; i < H / 2; i++) {
			const x = Math.fround(q * div[i]);
			out[q * H + 2 * i] = Math.sin(x);
			out[q * H + 2 * i + 1] = Math.cos(x);
		}
	}
	return out;
}

/** Sinusoidal time features (nar_time_features): cosines first. */
export function timeFeatures(t: number): Float32Array {
	const out = new Float32Array(256);
	for (let i = 0; i < 128; i++) {
		const f = Math.exp((-Math.log(10000) * i) / 128);
		out[i] = Math.cos(t * f);
		out[128 + i] = Math.sin(t * f);
	}
	return out;
}

const H = 2048;
const QKV = 4096;
const FF = 6144;
/** Rows per chunk of the row-wise work (prefill tokens, NAR MLP rows). */
const PREFILL_CHUNK = 2048;
const NAR_CHUNK = 2048;
const GEMM_SMALL: GemmShape = { BM: 64, BN: 64, TM: 4, TN: 4, BK: 32 };
/**
 * Decode-step recordings kept (rows of a step x LM-head windows x chunk counts); the one unused
 * the longest goes first. A guessed score (decodeEach) replays steps of 1 to GEMV_FAST_MAX rows
 * in turn, and near a chunk boundary each at two chunk counts.
 */
const MAX_GRAPHS = 8;
/** Activation rows up to which the matrix-vector kernel is used instead of the tiled GEMM. */
const GEMV_MAX = 8;
/** Sound-tower rows beyond which every layer is its own command buffer (GPU watchdogs). */
const NAR_SUBMIT_EVERY_LAYER = 1024;
/**
 * Paced mode (Gpu.paced): rows of row-wise work and of attention queued at a time. A multiple of
 * 64, the widest attention tile, so chunked attention runs the same workgroups as unchunked.
 */
const PACED_ROWS = 512;
/**
 * Paced mode: slices a decode step is replayed in (each but the last waited for). A step is
 * short (the weights read once): a few slices keep the waits, and the idle GPU, few.
 */
const PACED_DECODE_SLICES = 3;
/** Paced mode: rows x keys of attention queued at a time (512 rows over 2048 keys). */
const PACED_ATTENTION = 512 * 2048;

/**
 * Row chunks [start, end) of a paced pass: each starts at a multiple of `max` (a multiple of 64);
 * a remainder of at most GEMV_MAX rows joins the chunk before it. No chunk drops to the
 * matrix-vector kernel (M <= GEMV_MAX, other sums) unless N does, and a tile of attention covers
 * the same rows as without chunks: results bit for bit those of one dispatch.
 */
export function pacedChunks(N: number, max = PACED_ROWS): [number, number][] {
	const out: [number, number][] = [];
	for (let a = 0; a < N; a += max) out.push([a, Math.min(N, a + max)]);
	if (out.length > 1 && N - out[out.length - 1][0] <= GEMV_MAX) {
		out.pop();
		out[out.length - 1][1] = N;
	}
	return out;
}

/**
 * Query rows of attention a paced pass queues at a time over `keys` keys: PACED_ATTENTION
 * row-keys, a multiple of 64 (the widest tile) from 64 to PACED_ROWS.
 */
export function pacedAttentionRows(keys: number): number {
	const rows = Math.floor(PACED_ATTENTION / Math.max(1, keys) / 64) * 64;
	return Math.max(64, Math.min(PACED_ROWS, rows));
}

/** Run a pass step by step without pausing (see arLayer). */
function runSteps(steps: Generator<void>) {
	while (!steps.next().done) continue;
}

/**
 * Row chunks [start, end) of the sound tower's row-wise work (QKV, MLP): at most NAR_CHUNK rows,
 * sizes within a row of each other, so the down projection keeps a grid for the large GEMM tile
 * instead of 1024-row chunks and a small tail. The tile does not change a row's bits (validate.ts
 * tileParity). Rows that 1024-row chunks left in a tail of at most GEMV_MAX rows stay a chunk of
 * their own: those went through the matrix-vector kernel, whose sums run in another order, and
 * still do.
 */
export function narChunks(N: number, paced = false): [number, number][] {
	const tail = N > 1024 && N % 1024 <= GEMV_MAX ? N % 1024 : 0;
	const body = N - tail;
	// paced (Gpu.paced): smaller chunks of the same body, the same tail
	let out: [number, number][] = [];
	if (paced) out = pacedChunks(body);
	else {
		const k = Math.ceil(body / NAR_CHUNK);
		for (let i = 0; i < k; i++)
			out.push([Math.floor((i * body) / k), Math.floor(((i + 1) * body) / k)]);
	}
	if (tail) out.push([body, N]);
	return out;
}

/** The scratch buffers of an AR pass (arTokens takes them all before its first dispatch). */
interface ArBuffers {
	h: GPUBuffer;
	n: GPUBuffer;
	qkv: GPUBuffer;
	q: GPUBuffer;
	att: GPUBuffer;
	ids: GPUBuffer;
	inf: GPUBuffer;
	rope: GPUBuffer;
	part: GPUBuffer | null;
	logits: GPUBuffer | null;
}

/**
 * Fast mode's kernel families (fastcheck.ts turns off one that fails its self-test). The sound
 * tower's f16 kernels are families of their own: without 'gemmHalf' its products are those of
 * 'gemm' (or exact), without 'flash2' its attention is that of 'flash' (or exact).
 */
export type FastFamily = 'flash' | 'flash2' | 'decode' | 'gemv' | 'gemm' | 'gemmHalf';
export const FAST_FAMILIES: FastFamily[] = [
	'flash',
	'flash2',
	'decode',
	'gemv',
	'gemm',
	'gemmHalf'
];

export interface ForwardTimes {
	gpuMs?: number;
}

export class Backbone {
	gpu: Gpu;
	cfg: LMConfig | null = null;
	ar: ARWeights | null = null;
	nar: NARWeights | null = null;
	kv: KvCache;
	private scratch = new Map<string, GPUBuffer>();
	private narCache: { key: string; pe: GPUBuffer; rope: GPUBuffer; info: GPUBuffer } | null = null;
	private dummy: GPUBuffer;

	constructor(gpu: Gpu) {
		this.gpu = gpu;
		this.kv = new KvCache(gpu);
		this.dummy = gpu.buffer(256, 'dummy');
		// kernels by the device's workgroup memory (WG_BYTES); init() refused devices below the minimum
		const mem = gpu.wgMem;
		const f16 = gpu.info.f16;
		this.flashVariant =
			f16 && mem >= WG_BYTES.flashF16x64
				? 'f16x64'
				: f16 && mem >= WG_BYTES.flashF16x32
					? 'f16x32'
					: 'f32';
		this.gemmShape = mem >= gemmBytes(GEMM_SHAPE) ? GEMM_SHAPE : GEMM_SMALL;
		this.fastShape = mem >= gemmBytes(GEMM_FAST) ? GEMM_FAST : GEMM_SMALL;
		this.halfShape = mem >= gemmHalfBytes(GEMM_SHAPE) ? GEMM_SHAPE : GEMM_SMALL;
		this.setProfile(fastProfile(gpu.info.vendor, gpu.info.architecture));
	}

	/** The fast kernels this GPU gains from (fastprofile.ts); tuning and validation set others. */
	profile: FastProfile = ALL_FAST;

	setProfile(profile: FastProfile) {
		this.profile = profile;
		this.smallGrid = profile.smallGrid;
		// another set of fast kernels: none runs before the self-test has seen it
		this.fastReady = false;
		this.fastBroken.clear();
		this.dropGraphs();
	}

	/**
	 * Fast mode (backend.ts setFastMode): kernels that change float rounding only (PERF O1-O4).
	 * Off: every dispatch is the exact kernel, bit-identical to the engine before fast mode.
	 */
	fast = true;

	/** Fast families that failed their self-test on this device (fastcheck.ts): exact instead. */
	fastBroken = new Set<FastFamily>();

	/** Set by fastcheck.ts once the self-test ran on this device: no fast kernel runs before. */
	fastReady = false;

	/** Fast mode is on, and family `f` is worth it on this GPU and passed its self-test. */
	fastFor(f: FastFamily) {
		return this.fast && this.fastReady && this.gains(f) && !this.fastBroken.has(f);
	}

	/** Whether this GPU's profile uses family `f` at all (the self-test skips the others). */
	gains(f: FastFamily) {
		return f === 'gemv' ? this.profile.gemvFrom <= GEMV_FAST_MAX : this.profile[f];
	}

	/**
	 * Every fast kernel source a run can dispatch on this device, by family (the self-test
	 * compiles them all inside error scopes, so none compiles for the first time mid-run).
	 */
	fastVariants(): Record<FastFamily, string[]> {
		const fmts: WFormat[] = ['q6k', 'q8', 'f32'];
		const gemv: string[] = [];
		for (const f of fmts)
			for (let M = Math.max(1, this.profile.gemvFrom); M <= GEMV_FAST_MAX; M++)
				for (const R of M <= 2 ? [4, 2, 1] : [2, 1])
					gemv.push(gemvFastKernel(f, M, R, this.gemvReduce));
		const gemm: string[] = [];
		for (const f of fmts)
			for (const sh of new Set([this.fastShape, GEMM_SMALL])) gemm.push(gemmKernel(f, sh, true));
		// the decoder's conv kernels (VaeRunner: plain, read_write input, stacked transposed phases)
		const conv = this.gpu.wgMem >= gemmBytes(CONV_SHAPE) ? CONV_SHAPE : CONV_SMALL;
		gemm.push(
			convKernel(conv, false, false, true),
			convKernel(conv, true, false, true),
			convKernel(conv, false, true, true)
		);
		// the sound tower's f16 kernels, where the device can run them
		const gemmHalf: string[] = [];
		if (this.gpu.info.f16 && this.gpu.wgMem >= gemmHalfBytes(GEMM_SMALL))
			for (const f of fmts)
				for (const sh of new Set([this.halfShape, GEMM_SMALL]))
					gemmHalf.push(gemmHalfKernel(f, sh));
		return {
			flash: this.flashSG64 ? [ATTN_FLASH_SG64] : [],
			flash2: this.flashSG64 ? [ATTN_FLASH_SG2, Q_HALF] : [],
			decode: this.subgroupsOf(16) ? [ATTN_DECODE_SG] : [],
			gemv,
			gemm,
			gemmHalf
		};
	}

	/**
	 * Subgroups of at least `n` lanes in invocation order: the adapter's minimum size must be
	 * known and >= n (a driver may pick the width per kernel), and the probe must have seen the
	 * invocation order (gpu.info.subgroupLinear).
	 */
	private subgroupsOf(n: number) {
		const i = this.gpu.info;
		return i.subgroups && i.subgroupMin >= n && i.subgroupLinear >= n;
	}

	/** The kernels fast mode uses on this device (each falls back to the exact one without it). */
	fastPaths() {
		return {
			flash: this.fastFor('flash') && this.flashSG64 ? 'sg64' : 'exact',
			decodeAttention: this.fastFor('decode') && this.subgroupsOf(16) ? 'subgroups' : 'exact',
			gemv: this.fastFor('gemv')
				? `rows-${this.gemvReduce}${this.profile.gemvFrom > 1 ? ` from ${this.profile.gemvFrom} streams` : ''}`
				: 'exact',
			gemm: this.fastFor('gemm') ? `${this.fastShape.BM}x${this.fastShape.BN} fma` : 'exact',
			conv: this.fastFor('gemm') ? 'fma' : 'exact',
			// the sound tower's own kernels ('' where it runs the ones above)
			soundFlash: this.flash2 ? 'sg2 f16' : '',
			soundGemm: this.halfGemm ? `${this.halfShape.BM}x${this.halfShape.BN} f16` : ''
		};
	}

	/** fastPaths() by the part of the model, for the page (backend.ts KernelReport). */
	kernelReport(): KernelReport {
		const kind = (on: boolean): KernelKind => (on ? 'fast' : 'exact');
		// each kind once, the fastest first
		const kinds = (...used: KernelKind[]) =>
			(['f16', 'fast', 'exact'] as const).filter((k) => used.includes(k));
		const flash = kind(this.fastFor('flash') && this.flashSG64);
		const gemm = kind(this.fastFor('gemm'));
		const gemv = this.fastFor('gemv');
		const music = kinds(
			flash,
			gemm,
			kind(this.fastFor('decode') && this.subgroupsOf(16)),
			kind(gemv),
			// steps of fewer rows keep the exact one
			kind(gemv && this.profile.gemvFrom <= 1)
		);
		const sound = kinds(this.flash2 ? 'f16' : flash, this.halfGemm ? 'f16' : gemm);
		const decoder = kinds(gemm);
		const exact = [music, sound, decoder].every((p) => p.every((k) => k === 'exact'));
		const use = !exact
			? 'fast'
			: !this.fast
				? 'off'
				: FAST_FAMILIES.some((f) => this.gains(f))
					? 'unfit'
					: 'untimed';
		return { use, music, sound, decoder };
	}

	/** ATTN_FLASH_SG64 replaces the f16x64 variant where the device allows it. */
	private get flashSG64() {
		return (
			this.flashVariant === 'f16x64' &&
			this.gpu.info.f16 &&
			this.gpu.wgMem >= WG_BYTES.flashSG64 &&
			this.subgroupsOf(16)
		);
	}

	/** How fast mode's GEMV reduces its 32 lanes (gemvFastKernel). */
	private get gemvReduce(): 'add' | 'xor' | 'none' {
		// the exact GEMV's own condition first, so fast mode never reduces slower than exact: the
		// same subgroupAdd over 32 consecutive lanes the exact GEMV has always relied on (the
		// self-test checks the result against it either way)
		if (this.useSubgroups) return 'add';
		return this.subgroupsOf(32) ? 'xor' : 'none';
	}

	/** Grids with fewer workgroups than this take the small tile (fastcheck lowers it). */
	smallGrid = ALL_FAST.smallGrid;

	/** Tile of fast mode's GEMM (overridable for tuning, like gemmShape). */
	fastShape: GemmShape = GEMM_FAST;

	/** Tile of the sound tower's f16 GEMM (overridable for tuning). */
	halfShape: GemmShape = GEMM_SHAPE;

	/**
	 * The sound tower's products run in f16 (gemmHalfKernel): with shader-f16 and the small tile's
	 * workgroup memory; else they are fast mode's GEMM, or the exact one.
	 */
	get halfGemm() {
		return (
			this.fastFor('gemmHalf') && this.gpu.info.f16 && this.gpu.wgMem >= gemmHalfBytes(GEMM_SMALL)
		);
	}

	/**
	 * Scratch buffer `name` of at least `bytes`. Growing one replaces it: a pass takes all its
	 * buffers before its first dispatch (arTokens, narVelocity), never between dispatches.
	 */
	buf(name: string, bytes: number): GPUBuffer {
		const b = this.scratch.get(name);
		if (b && b.size >= bytes) return b;
		// the dispatches before would keep the old buffer, those after get the new one: their
		// data would not meet (silently wrong output), so a pass growing one mid-way is a bug
		if (b && this.gpu.queued)
			throw new Error(`Scratch buffer ${name} grown while work that may bind it is queued`);
		// the replacement first: if it cannot be made, the map still holds a live buffer
		const nb = this.gpu.buffer(bytes, name);
		this.scratch.set(name, nb);
		this.gpu.free(b);
		this.gen++;
		this.dropGraphs();
		return nb;
	}

	freeScratch() {
		this.gen++;
		this.dropGraphs();
		for (const b of this.scratch.values()) this.gpu.free(b);
		this.scratch.clear();
		if (this.narCache) {
			this.gpu.free(this.narCache.pe);
			this.gpu.free(this.narCache.rope);
			this.gpu.free(this.narCache.info);
			this.narCache = null;
		}
	}

	private upload(name: string, data: ArrayBufferView): GPUBuffer {
		const b = this.buf(name, Math.max(16, data.byteLength));
		this.gpu.write(b, 0, data);
		return b;
	}

	// ---------------------------------------------------------------- primitives

	/**
	 * Y rows (yoff + m*ldy + col) for m < M, col over the weight's row window [r0, r0 + rows):
	 * Y (+)= X W^T (+ bias).
	 */
	mm(
		w: QWeight,
		x: GPUBuffer,
		xoff: number,
		ldx: number,
		M: number,
		y: GPUBuffer,
		yoff: number,
		ldy: number,
		o: {
			bias?: GPUBuffer;
			acc?: boolean;
			r0?: number;
			rows?: number;
			/** GEMV only: RMSNorm X on the fly with this weight (fused input norm). */
			norm?: GPUBuffer;
			/** GEMV only: X is [gate | up] of width 2K, the input is silu(gate) * up. */
			swiglu?: boolean;
			/** A product of the sound tower: fast mode may round its operands to f16 (halfGemm). */
			sound?: boolean;
		} = {}
	) {
		const r0 = o.r0 ?? 0;
		const r1 = r0 + (o.rows ?? w.N);
		const flags = (o.bias ? 1 : 0) | (o.acc ? 2 : 0);
		const gemv = M <= GEMV_MAX;
		if (!gemv && (o.norm || o.swiglu)) throw new Error('fused norm / swiglu need the GEMV path');
		const mode: GemvMode = o.norm ? 'norm' : o.swiglu ? 'swiglu' : 'plain';
		const eps = new Uint32Array(new Float32Array([this.cfg?.eps ?? 1e-6]).buffer)[0];
		// a grid too small to fill the GPU (short NAR blocks, short prefills) takes smaller tiles
		const fastGemm = this.fastFor('gemm');
		const half = !gemv && !!o.sound && this.halfGemm;
		const big = half ? this.halfShape : fastGemm ? this.fastShape : this.gemmShape;
		const sh =
			big === GEMM_SMALL ||
			Math.ceil(M / big.BM) * Math.ceil((o.rows ?? w.N) / big.BN) < this.smallGrid
				? GEMM_SMALL
				: big;
		const xsK = GEMV_TUNE.xshared && mode === 'plain' && M * w.K <= GEMV_XS_MAX ? w.K : 0;
		// fast mode's GEMV: R output rows a lane group (the fused modes keep the exact kernel)
		const fastGemv =
			M >= this.profile.gemvFrom && M <= GEMV_FAST_MAX && this.fastFor('gemv') && mode === 'plain';
		const R = fastGemv ? gemvFastRows(M, o.rows ?? w.N) : 0;
		const rowsPerWg = fastGemv ? 8 * R : 256 / GEMV_TUNE.lanes;
		const code = fastGemv
			? gemvFastKernel(w.fmt, M, R, this.gemvReduce)
			: gemv
				? gemvKernel(w.fmt, M, this.useSubgroups, GEMV_TUNE.unroll, GEMV_TUNE.lanes, mode, xsK)
				: half
					? gemmHalfKernel(w.fmt, sh, !!this.halfProbe)
					: gemmKernel(w.fmt, sh, fastGemm);
		// debug (halfProbe): the product's slot of maxima, by layer and shape
		const probe = half ? this.halfProbe : null;
		const slot = this.probeLayer * 5 + (w.K === FF ? 3 : w.N === 2 * FF ? 2 : w.N === H ? 1 : 0);
		for (const part of w.parts) {
			const a = Math.max(r0, part.row0);
			const b = Math.min(r1, part.row0 + part.rows);
			if (a >= b) continue;
			const N = b - a;
			const params = p(
				M,
				N,
				w.K,
				w.rw,
				ldx,
				ldy,
				xoff,
				yoff,
				a - r0,
				flags,
				a - part.row0,
				probe ? slot : eps
			);
			const bufs = [part.buf, x, y, o.bias ?? this.dummy];
			if (o.norm) bufs.push(o.norm);
			if (probe) bufs.push(probe);
			if (gemv) {
				const wgs = Math.ceil(N / rowsPerWg);
				const gx = Math.min(wgs, 32768);
				this.gpu.dispatch(code, bufs, params, [gx, Math.ceil(wgs / gx)], `gemv.${w.fmt}`);
			} else {
				this.gpu.dispatch(
					code,
					bufs,
					params,
					[Math.ceil(N / sh.BN), Math.ceil(M / sh.BM)],
					// profiling: each product by its shape
					`${half ? 'gemm_half' : 'gemm'}.${w.fmt}${this.gpu.profile ? `.${w.K}x${w.N}` : ''}`
				);
			}
		}
	}

	/** Decode-path fusions (RMSNorm into the next GEMV, SwiGLU into the down GEMV). */
	// Off: measured slower on M3 (every GEMV workgroup redoes the per-row work): 1 set 22.2 ms
	// unfused vs 24.1 (SwiGLU fused) vs 38.3 ms/step (norm + SwiGLU), validate.ts benchDecodeAB.
	fuse = { norm: false, swiglu: false };

	/** Tile shape of the GEMM kernel (overridable for tuning). */
	gemmShape: GemmShape = GEMM_SHAPE;

	get useSubgroups() {
		const i = this.gpu.info;
		return i.subgroups && i.subgroupMin === 32 && i.subgroupMax === 32;
	}

	/** Flash attention over keys [cache rows 0..nA) ++ [second source 0..nB); see ATTN_FLASH. */
	flash(
		q: GPUBuffer,
		kc: GPUBuffer,
		vc: GPUBuffer,
		kb: GPUBuffer,
		vb: GPUBuffer,
		y: GPUBuffer,
		S: number,
		nA: number,
		nB: number,
		aBase: number,
		aStride: number,
		bStride: number,
		causal0: number,
		/** The first query row of a chunk of S (paced): Q and Y from that row, positions shifted. */
		q0 = 0,
		/**
		 * The sound tower's attention: where `flash2` holds it runs ATTN_FLASH_SG2, and `q` must be
		 * the scaled f16 Q that qHalf made.
		 */
		sound = false
	) {
		const v = this.gpu.info.f16 ? this.flashVariant : 'f32';
		const sg64 = this.fastFor('flash') && v === 'f16x64' && this.flashSG64;
		const sg2 = sound && this.flash2;
		// debug: the sound tower's kernel that records its largest f16 sum (halfProbe), or the one
		// that counts its all-zero P V steps (attention sparsity); either buffer is bound after Y
		const probe = sg2 ? this.halfProbe : null;
		const count = sg64 && !sg2 ? this.attnCount : null;
		const params = p(
			S,
			nA,
			nB,
			aBase,
			aStride,
			bStride,
			causal0 === 0xffffffff ? causal0 : causal0 + q0,
			q0,
			q0,
			['f', 1 / Math.sqrt(128)],
			probe ? 2 * (this.probeLayer * 5 + 4) : 0,
			0
		);
		const [code, positions] = sg2
			? [probe ? ATTN_FLASH_SG2_PROBE : ATTN_FLASH_SG2, 32]
			: sg64
				? [count ? ATTN_FLASH_SG64_COUNT : ATTN_FLASH_SG64, 32]
				: v === 'f16x64'
					? [ATTN_FLASH_F16_64, 32]
					: v === 'f16x32'
						? [ATTN_FLASH_F16, 16]
						: [ATTN_FLASH, 8];
		const extra = probe ?? count;
		this.gpu.dispatch(
			code,
			extra ? [q, kc, vc, kb, vb, y, extra] : [q, kc, vc, kb, vb, y],
			params,
			[Math.ceil(S / positions), 8],
			sg2 ? 'attn_sg2' : sg64 ? 'attn_sg64' : `attn_${v}`
		);
	}

	/**
	 * Debug: when set, the sound tower's f16 kernels record their largest f16 sums here, as f32
	 * bits, five slots of two a layer: the products qkv, o, gate / up and down ([0] the largest
	 * sum of a K step, [1] the largest input), then attention ([0] the largest P V sum of a tile).
	 */
	halfProbe: GPUBuffer | null = null;
	/** The sound tower's layer being queued (halfProbe's slots). */
	private probeLayer = 0;

	/**
	 * The sound tower's attention is ATTN_FLASH_SG2: on a device that could run ATTN_FLASH_SG64
	 * (it needs the same); else the sound tower runs ATTN_FLASH_SG64 or the exact kernel.
	 */
	get flash2() {
		return this.fastFor('flash2') && this.gpu.info.f16 && this.flashSG64;
	}

	/** Q [rows, 2048] times the attention scale, rounded to f16 (Q_HALF): ATTN_FLASH_SG2's Q. */
	qHalf(q: GPUBuffer, qh: GPUBuffer, rows: number) {
		const n = Math.ceil((rows * H) / 4 / 256);
		const gx = Math.min(n, 32768);
		this.gpu.dispatch(
			Q_HALF,
			[q, qh],
			p((rows * H) / 4, ['f', 1 / Math.sqrt(128)], 0, 0),
			[gx, Math.ceil(n / gx)],
			'q_half'
		);
	}

	/** Debug: when set, fast mode's flash attention counts its all-zero P V steps here (u32 x 4). */
	attnCount: GPUBuffer | null = null;

	/** Flash attention kernel: f16 tiles with 64 or 32 query rows a workgroup (needs shader-f16), or f32. */
	flashVariant: 'f16x64' | 'f16x32' | 'f32' = 'f16x64';

	rmsnorm(x: GPUBuffer, xoff: number, rows: number, w: GPUBuffer, y: GPUBuffer, yoff: number) {
		const gx = Math.min(rows, 32768);
		this.gpu.dispatch(
			RMSNORM,
			[x, w, y],
			p(H, H, H, xoff, yoff, ['f', this.cfg!.eps], 0, 0),
			[gx, Math.ceil(rows / gx)],
			'rmsnorm'
		);
	}

	private swiglu(x: GPUBuffer, y: GPUBuffer, M: number) {
		const n = Math.ceil((M * FF) / 4 / 256);
		const gx = Math.min(n, 32768);
		this.gpu.dispatch(SWIGLU, [x, y], p(M, FF), [gx, Math.ceil(n / gx)], 'swiglu');
	}

	/**
	 * One layer's MLP over rows [rowOff, rowOff + M) of h (accumulated into h), in two steps (a
	 * paced pass waits between them): norm + gate / up, then down.
	 */
	private *mlpSteps(
		ly: Layer,
		h: GPUBuffer,
		n: GPUBuffer,
		rowOff: number,
		M: number,
		/** The sound tower's MLP (mm's `sound`). */
		sound = false
	): Generator<void> {
		const gu = this.buf('gu', M * 2 * FF * 4);
		const small = M <= GEMV_MAX;
		// decode (GEMV) path: post-attention norm fused into gate/up, SwiGLU fused into down
		if (small && this.fuse.norm)
			this.mm(ly.gateUp, h, rowOff * H, H, M, gu, 0, 2 * FF, { norm: ly.postNorm });
		else {
			this.rmsnorm(h, rowOff * H, M, ly.postNorm, n, 0);
			this.mm(ly.gateUp, n, 0, H, M, gu, 0, 2 * FF, { sound });
		}
		if (small && this.fuse.swiglu) {
			yield;
			this.mm(ly.down, gu, 0, 2 * FF, M, h, rowOff * H, H, { acc: true, swiglu: true });
		} else {
			const f = this.buf('ff', M * FF * 4);
			this.swiglu(gu, f, M);
			yield;
			this.mm(ly.down, f, 0, FF, M, h, rowOff * H, H, { acc: true, sound });
		}
	}

	// ---------------------------------------------------------------- AR

	/**
	 * Run tokens through the AR tower. info[2i], info[2i+1] = (cache base of the token's set,
	 * the row it lands in = its position). `prefill` = all tokens belong to one set and form a
	 * causal block starting at row p0. Returns logits of the selected rows (`lastOnly`: only the
	 * final token) for vocabulary rows [row0, row0 + rows); rows = 0: no final norm, LM head or
	 * readback (the work is submitted), an empty array.
	 * Decode steps (no `prefill`) replay a recording of their dispatches (see `replay`).
	 * `reserve`: rows the scratch buffers are sized for when the pass has fewer (decodeEach: its
	 * steps differ in rows, and a buffer grown mid-stage would drop every recording).
	 */
	async arTokens(
		tokens: ArrayLike<number>,
		info: Uint32Array,
		prefill: { set: number; p0: number } | null,
		row0: number,
		rows: number,
		lastOnly: boolean,
		reserve = 0
	): Promise<Float32Array> {
		const S = tokens.length;
		const cfg = this.cfg!;
		await this.kv.ensure(cfg.layers);
		const maxLen = prefill
			? prefill.p0 + S
			: Math.max(...Array.from({ length: S }, (_, i) => info[2 * i + 1] + 1));
		const nchunks = Math.ceil(maxLen / DECODE_CHUNK);
		const M = lastOnly ? 1 : S;
		const cap = Math.max(S, reserve);
		// decode attention's partial sums, sized once for the cache's capacity: sized for the chunks
		// in use it was replaced every DECODE_CHUNK tokens, and every recording dropped with it. The
		// kernels find their slots by the chunk count, never by the buffer's size: no bit moves.
		const partChunks = Math.max(nchunks, Math.ceil(this.kv.rows / DECODE_CHUNK));
		if (cap > S) {
			this.buf('ids', cap * 4);
			this.buf('info', cap * 8);
			this.buf('rope', cap * 128 * 4);
		}
		// every buffer of the pass first (a replaced one bumps gen before a recording is keyed)
		const b = {
			h: this.buf('h', cap * H * 4),
			n: this.buf('n', cap * H * 4),
			qkv: this.buf('qkv', cap * QKV * 4),
			q: this.buf('q', cap * H * 4),
			att: this.buf('att', cap * H * 4),
			gu: this.buf('gu', cap * 2 * FF * 4),
			ff: this.buf('ff', cap * FF * 4),
			ids: this.upload('ids', Uint32Array.from(tokens)),
			inf: this.upload('info', info),
			rope: this.upload(
				'rope',
				ropeTable(
					Float64Array.from({ length: S }, (_, i) => info[2 * i + 1]),
					cfg.ropeTheta
				)
			),
			part: prefill && S > 1 ? null : this.buf('part', cap * 16 * partChunks * 130 * 4),
			logits: rows ? this.buf('logits', (lastOnly ? 1 : cap) * rows * 4) : null
		};
		if (prefill || !this.replay || this.gpu.profile) {
			if (this.gpu.paced) await this.arPassPaced(S, b, prefill, nchunks, row0, rows, lastOnly);
			else this.arPass(S, b, prefill, nchunks, row0, rows, lastOnly);
			if (!rows) {
				this.gpu.submit();
				return new Float32Array(0);
			}
			return this.gpu.readF32(b.logits!, 0, M * rows);
		}
		const w = this.ar!;
		const key = [
			S,
			row0,
			rows,
			nchunks,
			this.gen,
			this.kv.gen,
			this.weightsId(w),
			this.fast && this.fastReady,
			[...this.fastBroken].join('+'),
			this.fuse.norm,
			this.fuse.swiglu,
			GEMV_TUNE.unroll,
			GEMV_TUNE.lanes,
			GEMV_TUNE.xshared
		].join('|');
		let g = this.graphs.get(key);
		if (g) {
			// the last used last (a Map keeps the order its keys were set in)
			this.graphs.delete(key);
			this.graphs.set(key, g);
		} else {
			if (this.graphs.size >= MAX_GRAPHS) {
				// room for one: the recording unused the longest goes, the others stay
				const [oldest, og] = this.graphs.entries().next().value!;
				this.gpu.dropGraph(og);
				this.graphs.delete(oldest);
			}
			g = this.gpu.record(() => this.arPass(S, b, null, nchunks, row0, rows, false));
			this.graphs.set(key, g);
			this.graphStats.recorded++;
		}
		if (this.gpu.paced)
			await this.gpu.replayPaced(g, Math.ceil(this.cfg!.layers / PACED_DECODE_SLICES));
		else this.gpu.replay(g);
		this.graphStats.replayed++;
		if (!rows) {
			// no readback submits the last slice: a piece like the others when paced
			if (this.gpu.paced) await this.gpu.pace();
			else this.gpu.submit();
			return new Float32Array(0);
		}
		const out = await this.gpu.readF32(b.logits!, 0, M * rows);
		if (this.replayCheck) {
			// the same step again, dispatched immediately: it rewrites the same KV rows with the
			// same values, so its logits must equal the replay's bit for bit
			this.arPass(S, b, null, nchunks, row0, rows, false);
			const ref = await this.gpu.readF32(b.logits!, 0, M * rows);
			const x = new Uint32Array(out.buffer, out.byteOffset, out.length);
			const y = new Uint32Array(ref.buffer, ref.byteOffset, ref.length);
			let bad = 0;
			for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) bad++;
			this.replayChecks++;
			if (bad) throw new Error(`replayCheck: ${bad} of ${x.length} replayed logits differ`);
		}
		return out;
	}

	/** The dispatches of one AR pass (embedding, layers, final norm and LM head unless rows = 0). */
	private arPass(
		S: number,
		b: ArBuffers,
		prefill: { set: number; p0: number } | null,
		nchunks: number,
		row0: number,
		rows: number,
		lastOnly: boolean
	) {
		this.arEmbed(S, b);
		for (let l = 0; l < this.cfg!.layers; l++) {
			runSteps(this.arLayer(l, S, b, prefill, nchunks, false));
			this.gpu.cut();
			// a long prefill in one command buffer can trip a GPU watchdog (Windows TDR)
			if (S > GEMV_MAX && (l & 3) === 3) this.gpu.submit();
		}
		this.arHead(S, b, row0, rows, lastOnly);
	}

	/** A pass paced (Gpu.paced): its layers a step at a time, each waited for (see arLayer). */
	private async arPassPaced(
		S: number,
		b: ArBuffers,
		prefill: { set: number; p0: number } | null,
		nchunks: number,
		row0: number,
		rows: number,
		lastOnly: boolean
	) {
		this.arEmbed(S, b);
		for (let l = 0; l < this.cfg!.layers; l++) {
			const steps = this.arLayer(l, S, b, prefill, nchunks, true);
			while (!steps.next().done) await this.gpu.pace();
			await this.gpu.pace();
		}
		this.arHead(S, b, row0, rows, lastOnly);
	}

	private arEmbed(S: number, b: ArBuffers) {
		const w = this.ar!;
		for (const part of w.embed.parts)
			this.gpu.dispatch(
				embedKernel(w.embed.fmt),
				[part.buf, b.ids, b.h],
				p(H, w.embed.rw, part.row0, part.rows),
				S,
				'embed'
			);
	}

	/**
	 * Layer l of an AR pass. `paced` (a prefill of more than GEMV_MAX rows): its row-wise work and
	 * attention go a chunk of rows at a time (pacedChunks), a step after each for the caller to
	 * wait at; else one dispatch each, the same as ever, and no step.
	 */
	private *arLayer(
		l: number,
		S: number,
		b: ArBuffers,
		prefill: { set: number; p0: number } | null,
		nchunks: number,
		paced: boolean
	): Generator<void> {
		const ly = this.ar!.layers[l];
		const cfg = this.cfg!;
		const kv = this.kv;
		const { h, n, qkv, q, att, inf, rope, part } = b;
		const chunked = paced && S > GEMV_MAX;
		const rowChunks: [number, number][] = chunked ? pacedChunks(S) : [[0, S]];
		// attention costs rows x keys: fewer rows a chunk over a longer context
		const attnChunks: [number, number][] =
			chunked && prefill ? pacedChunks(S, pacedAttentionRows(prefill.p0 + S)) : [[0, S]];
		if (S <= GEMV_MAX && this.fuse.norm)
			this.mm(ly.qkv, h, 0, H, S, qkv, 0, QKV, { norm: ly.inNorm });
		else {
			this.rmsnorm(h, 0, S, ly.inNorm, n, 0);
			for (const [c0, c1] of rowChunks) {
				this.mm(ly.qkv, n, c0 * H, H, c1 - c0, qkv, c0 * QKV, QKV);
				if (chunked) yield;
			}
		}
		this.gpu.dispatch(
			QKNORM_ROPE,
			[qkv, ly.qNorm, ly.kNorm, rope, inf, q, kv.k[l], kv.v[l]],
			p(S, QKV, 0, kv.rows, ['f', cfg.eps], 0, 0, 0),
			[32, S],
			'qknorm_rope'
		);
		if (part) {
			this.gpu.dispatch(
				this.fastFor('decode') && this.subgroupsOf(16) ? ATTN_DECODE_SG : ATTN_DECODE,
				[q, kv.k[l], kv.v[l], inf, part],
				p(DECODE_CHUNK, nchunks, kv.rows, ['f', 1 / Math.sqrt(128)]),
				[nchunks, 8, S],
				'attn_decode'
			);
			this.gpu.dispatch(ATTN_COMBINE, [part, att], p(nchunks, 0, 0, 0), [16, S], 'attn_combine');
		} else {
			const pf = prefill!;
			for (const [c0, c1] of attnChunks) {
				this.flash(
					q,
					kv.k[l],
					kv.v[l],
					kv.k[l],
					kv.v[l],
					att,
					c1 - c0,
					pf.p0 + S,
					0,
					kv.base(pf.set),
					kv.rows,
					0,
					pf.p0,
					c0
				);
				if (chunked) yield;
			}
		}
		for (const [c0, c1] of rowChunks) {
			this.mm(ly.o, att, c0 * H, H, c1 - c0, h, c0 * H, H, { acc: true });
			if (chunked) yield;
		}
		for (const [c0, c1] of rowChunks) {
			const steps = this.mlpSteps(ly, h, n, c0, c1 - c0);
			if (chunked) yield* steps;
			else runSteps(steps);
			if (chunked) yield;
		}
	}

	/** The final norm and the LM head's window of logits (nothing when rows = 0). */
	private arHead(S: number, b: ArBuffers, row0: number, rows: number, lastOnly: boolean) {
		if (!rows) return;
		const w = this.ar!;
		const M = lastOnly ? 1 : S;
		const first = lastOnly ? S - 1 : 0;
		const logits = b.logits!;
		if (M <= GEMV_MAX && this.fuse.norm)
			this.mm(w.head, b.h, first * H, H, M, logits, 0, rows, { r0: row0, rows, norm: w.norm });
		else {
			this.rmsnorm(b.h, first * H, M, w.norm, b.n, 0);
			this.mm(w.head, b.n, 0, H, M, logits, 0, rows, { r0: row0, rows });
		}
	}

	/**
	 * Decode steps replay a recording of their dispatches (Gpu.record: pipelines, bind groups and
	 * one persistent uniform buffer at dynamic offsets) keyed by row count (streams, or the tokens
	 * of a decodeEach), LM-head window, decode-attention chunk count and the generations of every
	 * buffer they bind; ids, info and rope are written each step. Off: every step dispatches anew.
	 */
	replay = true;
	/** Debug: run each replayed decode step immediately too and require bit-equal logits. */
	replayCheck = false;
	/** Steps the replay check compared. */
	replayChecks = 0;
	/** Decode recordings made, and decode steps replayed (each recording at least once). */
	graphStats = { recorded: 0, replayed: 0 };
	private graphs = new Map<string, Graph>();
	/** Bumped whenever a buffer a recording may bind is replaced or freed (scratch, weights). */
	private gen = 0;
	private weightIds = new WeakMap<object, number>();
	private nextWeightId = 0;
	private weightsId(w: object) {
		let i = this.weightIds.get(w);
		if (i === undefined) this.weightIds.set(w, (i = ++this.nextWeightId));
		return i;
	}

	/** Free every recording (their buffers changed, or too many keys). */
	dropGraphs() {
		for (const g of this.graphs.values()) this.gpu.dropGraph(g);
		this.graphs.clear();
	}

	/** Token ids must index the embedding (an id outside it would leave a stale row). */
	checkTokens(tokens: ArrayLike<number>) {
		const V = this.cfg!.vocab;
		for (let i = 0; i < tokens.length; i++)
			if (!(Number.isInteger(tokens[i]) && tokens[i] >= 0 && tokens[i] < V))
				throw new Error(`Token id ${tokens[i]} is outside the vocabulary (0..${V - 1})`);
	}

	/** Prefill `tokens` into `set` (chunked), returning the logits of the last token. */
	async prefill(
		set: number,
		tokens: Int32Array,
		row0: number,
		rows: number
	): Promise<Float32Array> {
		const kv = this.kv;
		this.checkTokens(tokens);
		let p0 = kv.lens[set] ?? 0;
		if (p0 + tokens.length > kv.rows)
			throw new Error(`KV set ${set} overflows: ${p0} + ${tokens.length} > ${kv.rows} rows`);
		let out: Float32Array | null = null;
		for (let c = 0; c < tokens.length; c += PREFILL_CHUNK) {
			const chunk = tokens.subarray(c, Math.min(tokens.length, c + PREFILL_CHUNK));
			const S = chunk.length;
			const info = new Uint32Array(2 * S);
			for (let i = 0; i < S; i++) {
				info[2 * i] = kv.base(set);
				info[2 * i + 1] = p0 + i;
			}
			const last = c + PREFILL_CHUNK >= tokens.length;
			// only the last chunk's logits are read: the others skip the final norm, the LM head and
			// the readback (their work is submitted, the next chunk's uploads queue after it)
			out = await this.arTokens(chunk, info, { set, p0 }, row0, last ? rows : 0, true);
			p0 += S;
			kv.lens[set] = p0;
		}
		return out!;
	}

	async decode(tokens: Int32Array, sets: Int32Array, row0: number, rows: number) {
		const kv = this.kv;
		const S = tokens.length;
		if (S < 1 || sets.length !== S)
			throw new Error(`arForwardBatch: ${S} tokens for ${sets.length} sets (need one per set)`);
		if (S > GEMV_MAX) throw new Error(`arForwardBatch: at most ${GEMV_MAX} sets per step`);
		this.checkTokens(tokens);
		const seen = new Set<number>();
		for (const s of sets) {
			if (!Number.isInteger(s) || s < 0 || s >= kv.sets)
				throw new Error(`arForwardBatch: no KV set ${s} (the cache has ${kv.sets})`);
			if (seen.has(s)) throw new Error(`arForwardBatch: set ${s} appears twice`);
			seen.add(s);
		}
		const info = new Uint32Array(2 * S);
		for (let i = 0; i < S; i++) {
			const s = sets[i];
			if (kv.lens[s] + 1 > kv.rows) throw new Error(`KV set ${s} is full (${kv.rows} rows)`);
			info[2 * i] = kv.base(s);
			info[2 * i + 1] = kv.lens[s];
		}
		const out = await this.arTokens(tokens, info, null, row0, rows, false);
		for (let i = 0; i < S; i++) kv.lens[sets[i]]++;
		return out;
	}

	/**
	 * Decode `tokens` into ONE set, at its rows len, len + 1, ..., in one pass, and give the
	 * logits of every one (arForwardEach). It is a decode step whose rows share a set, and causal
	 * as it stands: in each layer QKNORM_ROPE writes the K and V rows of all the tokens (each at
	 * its own Info row) before decode attention runs, and decode attention reads, for query i,
	 * keys 0 up to its own row Info[2i + 1] and none after. So token i attends to the cache and to
	 * the tokens of the call before it, as a step of its own would. Only the rounding differs:
	 * the matrix-vector kernels are picked by the row count (mm).
	 */
	async decodeEach(set: number, tokens: Int32Array, row0: number, rows: number) {
		const kv = this.kv;
		const S = tokens.length;
		if (S < 1 || S > GEMV_MAX)
			throw new Error(`arForwardEach: ${S} tokens (1 to ${GEMV_MAX} a forward)`);
		this.checkTokens(tokens);
		if (!Number.isInteger(set) || set < 0 || set >= kv.sets)
			throw new Error(`arForwardEach: no KV set ${set} (the cache has ${kv.sets})`);
		const len = kv.lens[set];
		if (len + S > kv.rows)
			throw new Error(`KV set ${set} overflows: ${len} + ${S} > ${kv.rows} rows`);
		const info = new Uint32Array(2 * S);
		for (let i = 0; i < S; i++) {
			info[2 * i] = kv.base(set);
			info[2 * i + 1] = len + i;
		}
		// the steps of a guessed score take 1 to GEMV_FAST_MAX rows in turn: buffers for the most
		const out = await this.arTokens(tokens, info, null, row0, rows, false, GEMV_FAST_MAX);
		kv.lens[set] = len + S;
		return out;
	}

	// ---------------------------------------------------------------- NAR

	async narVelocity(x: Float32Array, T: number, arLen: number, set: number, t: number) {
		const w = this.nar!;
		const cfg = this.cfg!;
		const kv = this.kv;
		await kv.ensure(cfg.layers);
		if (arLen > kv.rows || arLen > (kv.lens[set] ?? 0))
			throw new Error(
				`NAR prefix ${arLen} exceeds what KV set ${set} holds (${kv.lens[set] ?? 0})`
			);
		const N = T + 2;
		const key = `${N}/${arLen}`;
		if (this.narCache?.key !== key) {
			const prev = this.narCache;
			this.narCache = null;
			if (prev) {
				this.gpu.free(prev.pe);
				this.gpu.free(prev.rope);
				this.gpu.free(prev.info);
			}
			const pe = this.gpu.buffer(N * H * 4, 'nar.pe');
			this.gpu.write(pe, 0, posTable(N, H));
			const pos = new Float64Array(N);
			for (let i = 0; i < N; i++) pos[i] = arLen + i;
			const rope = this.gpu.buffer(N * 128 * 4, 'nar.rope');
			this.gpu.write(rope, 0, ropeTable(pos, cfg.ropeTheta));
			const info = new Uint32Array(2 * N);
			for (let i = 0; i < N; i++) info[2 * i + 1] = i;
			const ib = this.gpu.buffer(info.byteLength, 'nar.info');
			this.gpu.write(ib, 0, info);
			this.narCache = { key, pe, rope, info: ib };
		}
		const { pe, rope, info } = this.narCache;
		const xin = new Float32Array(N * 64);
		xin.set(x.subarray(0, T * 64), 64);
		// paced (Gpu.paced): smaller row chunks, attention and the O projection in chunks too, and a
		// wait after each, so the GPU is never handed more than a chunk at a time
		const paced = this.gpu.paced;
		const chunks = narChunks(N, paced);
		const C = Math.max(...chunks.map(([a, b]) => b - a));
		// every buffer of the pass before its first dispatch: a scratch buffer grown mid-pass is
		// destroyed while the dispatches queued before it still bind it, and the submit fails. The
		// MLP's gu / ff take the largest chunk (chunks differ by a row: a later one can be larger).
		const xb = this.upload('nar.x', xin);
		const tf = this.upload('nar.tf', timeFeatures(t));
		const temb0 = this.buf('nar.temb0', H * 4);
		const temb = this.buf('nar.temb', H * 4);
		const h = this.buf('nar.h', N * H * 4);
		const n = this.buf('nar.n', N * H * 4);
		const q = this.buf('nar.q', N * H * 4);
		const att = this.buf('nar.att', N * H * 4);
		// ATTN_FLASH_SG2 reads Q scaled and in f16 (6 MB a minute of song)
		const qhalf = this.flash2;
		// whole tiles of 32 rows: the kernel reads a partial one's missing rows and masks them out
		const qh = qhalf ? this.buf('nar.qh', Math.ceil(N / 32) * 32 * H * 2) : q;
		const kb = this.buf('nar.kb', N * 8 * 128 * 2);
		const vb = this.buf('nar.vb', N * 8 * 128 * 2);
		const qkv = this.buf('nar.qkv', C * QKV * 4);
		this.buf('gu', C * 2 * FF * 4);
		this.buf('ff', C * FF * 4);
		const v = this.buf('nar.v', T * 64 * 4);

		this.mm(w.t0, tf, 0, 256, 1, temb0, 0, H, { bias: w.t0B });
		this.gpu.dispatch(SILU, [temb0], p(H, 0, 0, 0), Math.ceil(H / 256), 'silu');
		this.mm(w.t1, temb0, 0, H, 1, temb, 0, H, { bias: w.t1B });
		this.mm(w.vae2llm, xb, 0, 64, N, h, 0, H, { bias: w.vae2llmB });
		const ne = Math.ceil((N * H) / 256);
		const gx = Math.min(ne, 32768);
		this.gpu.dispatch(ADD_ROWS, [temb, pe, h], p(N, H, 1, 1), [gx, Math.ceil(ne / gx)], 'add_rows');

		for (let l = 0; l < cfg.layers; l++) {
			const ly = w.layers[l];
			this.probeLayer = l;
			this.rmsnorm(h, 0, N, ly.inNorm, n, 0);
			for (const [c0, c1] of chunks) {
				const M = c1 - c0;
				this.mm(ly.qkv, n, c0 * H, H, M, qkv, 0, QKV, { sound: true });
				this.gpu.dispatch(
					QKNORM_ROPE,
					[qkv, ly.qNorm, ly.kNorm, rope, info, q, kb, vb],
					p(M, QKV, 0, N, ['f', cfg.eps], c0, 0, 0),
					[32, M],
					'qknorm_rope'
				);
				if (paced) await this.gpu.pace();
			}
			// every query row attends to every key (no mask): a chunk of rows is those rows' result;
			// fewer rows a chunk over a longer context (attention costs rows x keys)
			const rowChunks: [number, number][] = paced ? pacedChunks(N) : [[0, N]];
			const attnChunks: [number, number][] = paced
				? pacedChunks(N, pacedAttentionRows(arLen + N))
				: [[0, N]];
			if (qhalf) this.qHalf(q, qh, N);
			for (const [c0, c1] of attnChunks) {
				this.flash(
					qh,
					kv.k[l],
					kv.v[l],
					kb,
					vb,
					att,
					c1 - c0,
					arLen,
					N,
					kv.base(set),
					kv.rows,
					N,
					0xffffffff,
					c0,
					true
				);
				if (paced) await this.gpu.pace();
			}
			for (const [c0, c1] of rowChunks) {
				this.mm(ly.o, att, c0 * H, H, c1 - c0, h, c0 * H, H, { acc: true, sound: true });
				if (paced) await this.gpu.pace();
			}
			for (const [c0, c1] of chunks) {
				const steps = this.mlpSteps(ly, h, n, c0, c1 - c0, true);
				while (!steps.next().done) if (paced) await this.gpu.pace();
				if (paced) await this.gpu.pace();
			}
			// four layers of a long song in one command buffer can outlast a GPU watchdog
			// (Windows TDR, 2 s): past NAR_SUBMIT_EVERY_LAYER rows each layer is submitted alone
			if (N > NAR_SUBMIT_EVERY_LAYER || (l & 3) === 3) this.gpu.submit();
		}
		this.rmsnorm(h, H, T, w.norm, n, 0);
		this.mm(w.llm2vae, n, 0, H, T, v, 0, 64, { bias: w.llm2vaeB });
		return this.gpu.readF32(v, 0, T * 64);
	}

	freeAR() {
		if (this.ar) freeAR(this.gpu, this.ar);
		this.ar = null;
		this.freeScratch();
	}

	freeNAR() {
		if (this.nar) freeNAR(this.gpu, this.nar);
		this.nar = null;
		this.freeScratch();
	}

	dispose() {
		this.freeAR();
		this.freeNAR();
		this.kv.reset();
		this.gpu.free(this.dummy);
	}
}
