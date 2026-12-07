// Pure helpers of the onnx-webgpu engine (no GPU): the RoPE rows, the NAR's time features and
// frame embedding, computed on the CPU and fed to the graphs.

const H = 2048;
const HD = 128;
const ROPE_THETA = 1e6;

/** cos/sin rows [n, 64] for the given positions (angles in float64, rounded to float32). */
export function ropeRows(positions: ArrayLike<number>) {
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

/**
 * The decoder's windows over T latent frames: all of the same length W = min(T, core + 2·halo)
 * (identical shapes let onnxruntime reuse its buffers and pipelines), each clamped inside the
 * latent. A window keeps every frame it computes exactly: those with `halo` frames of context on
 * each side, or that reach a true end of the song. Greedy from the start, so no window is decoded
 * twice and the first and last windows keep more than `core` frames.
 */
export function vaeWindows(T: number, core: number, halo: number) {
	const W = Math.min(T, core + 2 * halo);
	const out: { left: number; n: number; start: number; end: number }[] = [];
	for (let start = 0; start < T;) {
		const left = Math.min(Math.max(0, start - halo), T - W);
		const end = left + W === T ? T : left + W - halo;
		out.push({ left, n: W, start, end });
		start = end;
	}
	return out;
}

/** Largest float16 attention-score buffer of one sound-tower run (the chunk's [8, 2C, keys]). */
export const NAR_SCORE_BUDGET = 512 * 2 ** 20;

/**
 * The query chunks of one sound-tower layer over N rows attending to `keys` keys. onnxruntime's
 * MultiHeadAttention (non-flash path) materialises float16 scores [8 KV heads, 2 query heads × C
 * rows, keys] in one buffer, and a run keeps every intermediate alive: C is the largest size whose
 * scores stay under min(budget, limit / 2), `limit` being the device's largest buffer or binding.
 * All chunks have the same size (one shape, so every run reuses the same buffers and pipelines),
 * balanced over the rows; the last one ends at N and may overlap its predecessor (those rows are
 * computed twice, identically). `maxRows` caps C (a dev override, to test the chunked path).
 */
export function narChunks(
	N: number,
	keys: number,
	limit: number,
	budget = NAR_SCORE_BUDGET,
	maxRows = Infinity
) {
	const cap = Math.min(budget, Math.floor(limit / 2));
	const max = Math.max(1, Math.min(maxRows, Math.floor(cap / (32 * keys))));
	const n = Math.ceil(N / max);
	const size = Math.ceil(N / n);
	const starts = Array.from({ length: n }, (_, i) => Math.min(i * size, N - size));
	return { size, starts };
}
