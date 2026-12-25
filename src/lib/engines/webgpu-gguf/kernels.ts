// WGSL kernels of the engine, generated per weight format and shape class.
//
// Weight formats on the GPU (all repacked at load from the GGUF blocks, see repackKernel):
//   q6k : per 256-element block 53 u32 = 32 words of low nibbles in element order (8 per word),
//         16 words of 2-bit highs (16 per word), 4 words of int8 scales (one per 16 elements),
//         one f32 super-scale. value = d * scale[g] * (q - 32).
//   q8  : per 32-element block 9 u32 = 8 words of int8 in element order + one f32 scale.
//   f32 : plain float32 rows.
// Every format exposes `wq(base, g)`: the 16 values of group g (elements 16g..16g+15) of the row
// whose first word is `base`, as a mat4x4 (column i = elements 4i..4i+3).

export type WFormat = 'q6k' | 'q8' | 'f32';

/** Repeat a snippet with i = 0..n-1: kernels unroll in source so private accumulators stay in
 * registers (a private array indexed in a loop the compiler does not unroll lives in memory). */
const U = (n: number, f: (i: number) => string, sep = '\n') =>
	Array.from({ length: n }, (_, i) => f(i)).join(sep);
const XYZW = 'xyzw';

/**
 * Generated kernel sources by their arguments: each is built once, and every dispatch passes the
 * same string object, so the pipeline cache's lookup hashes it once (V8 keeps a string's hash).
 */
const sources = new Map<string, string>();
function cached(key: string, build: () => string): string {
	let s = sources.get(key);
	if (s === undefined) {
		s = build();
		sources.set(key, s);
	}
	return s;
}
const shapeKey = (sh: GemmShape) => `${sh.BM},${sh.BN},${sh.TM},${sh.TN},${sh.BK}`;

/**
 * u32 words per row of K elements. q8: the K int8 values (K / 4 words), then the f16 scales of
 * the K / 32 blocks two to a word (34 bytes a block).
 */
export function rowWords(fmt: WFormat, K: number): number {
	if (fmt === 'q6k') return (K / 256) * 53;
	if (fmt === 'q8') return K / 4 + Math.ceil(K / 64);
	return K;
}

/** wq(base, g): the 16 weights of group g of the row at word `base`; `K` the row length (WGSL). */
function wfetch(fmt: WFormat, name = 'W', K = 'pr.K'): string {
	if (fmt === 'q6k')
		return /* wgsl */ `
fn wq(base: u32, g: u32) -> mat4x4<f32> {
  let b = base + (g >> 4u) * 53u;
  let gg = g & 15u;
  let l0 = ${name}[b + 2u * gg];
  let l1 = ${name}[b + 2u * gg + 1u];
  let h = ${name}[b + 32u + gg];
  let sw = ${name}[b + 48u + (gg >> 2u)];
  let d = bitcast<f32>(${name}[b + 52u]) * f32(extractBits(bitcast<i32>(sw), (gg & 3u) * 8u, 8u));
  let s4 = vec4<u32>(0u, 4u, 8u, 12u);
  let h4 = vec4<u32>(0u, 2u, 4u, 6u);
  let m4 = vec4<u32>(15u);
  let m2 = vec4<u32>(3u);
  let q0 = ((vec4<u32>(l0) >> s4) & m4) | (((vec4<u32>(h) >> h4) & m2) << vec4<u32>(4u));
  let q1 = ((vec4<u32>(l0 >> 16u) >> s4) & m4) | (((vec4<u32>(h >> 8u) >> h4) & m2) << vec4<u32>(4u));
  let q2 = ((vec4<u32>(l1) >> s4) & m4) | (((vec4<u32>(h >> 16u) >> h4) & m2) << vec4<u32>(4u));
  let q3 = ((vec4<u32>(l1 >> 16u) >> s4) & m4) | (((vec4<u32>(h >> 24u) >> h4) & m2) << vec4<u32>(4u));
  let o = vec4<f32>(32.0);
  return mat4x4<f32>((vec4<f32>(q0) - o) * d, (vec4<f32>(q1) - o) * d, (vec4<f32>(q2) - o) * d, (vec4<f32>(q3) - o) * d);
}`;
	if (fmt === 'q8')
		return /* wgsl */ `
fn i8x4(w: u32) -> vec4<f32> {
  let x = bitcast<i32>(w);
  return vec4<f32>(vec4<i32>(extractBits(x, 0u, 8u), extractBits(x, 8u, 8u), extractBits(x, 16u, 8u), extractBits(x, 24u, 8u)));
}
fn wq(base: u32, g: u32) -> mat4x4<f32> {
  let o = base + g * 4u;
  // block g / 2's scale: half (g / 2) & 1 of word g / 4 after the row's values
  let d = unpack2x16float(${name}[base + (${K} >> 2u) + (g >> 2u)])[(g >> 1u) & 1u];
  return mat4x4<f32>(i8x4(${name}[o]) * d, i8x4(${name}[o + 1u]) * d, i8x4(${name}[o + 2u]) * d, i8x4(${name}[o + 3u]) * d);
}`;
	return /* wgsl */ `
fn wv(o: u32) -> vec4<f32> {
  return bitcast<vec4<f32>>(vec4<u32>(${name}[o], ${name}[o + 1u], ${name}[o + 2u], ${name}[o + 3u]));
}
fn wq(base: u32, g: u32) -> mat4x4<f32> {
  let o = base + g * 16u;
  return mat4x4<f32>(wv(o), wv(o + 4u), wv(o + 8u), wv(o + 12u));
}`;
}

/**
 * Fast mode's weight fetch (gemvFastSource only; the exact kernels keep wfetch's text, so their
 * compiled code and bits stay those of the engine before fast mode):
 *   wqi(base, g): group g's 16 values as exact integers (q - 32 for q6k, the int8 for q8, the
 *   values for f32), columns in the element order of xperm(); wsd(base, g): the group's scale.
 * q6k spreads the 2-bit highs of four elements into bytes with two shift-or-mask steps (SWAR),
 * so its columns are elements (0 2 4 6), (1 3 5 7), (8 10 12 14), (9 11 13 15).
 */
function wfetchFast(fmt: WFormat, name = 'W', K = 'pr.K'): string {
	if (fmt === 'q6k')
		return /* wgsl */ `
// 2-bit fields at bits 4k (k < 4) to bits 8k
fn spread4(x: u32) -> u32 {
  let v = (x | (x << 8u)) & 0x00ff00ffu;
  return (v | (v << 4u)) & 0x0f0f0f0fu;
}
// q - 32 of four elements: low nibbles in the bytes of n, 2-bit highs in the bytes of hs
fn q6s(n: u32, hs: u32) -> vec4<f32> {
  let w = bitcast<i32>((n | (hs << 4u)) ^ 0x20202020u);
  return vec4<f32>(vec4<i32>(extractBits(w, 0u, 6u), extractBits(w, 8u, 6u), extractBits(w, 16u, 6u), extractBits(w, 24u, 6u)));
}
fn wqi(base: u32, g: u32) -> mat4x4<f32> {
  let b = base + (g >> 4u) * 53u;
  let gg = g & 15u;
  let l0 = ${name}[b + 2u * gg];
  let l1 = ${name}[b + 2u * gg + 1u];
  let h = ${name}[b + 32u + gg];
  return mat4x4<f32>(q6s(l0 & 0x0f0f0f0fu, spread4(h & 0x3333u)), q6s((l0 >> 4u) & 0x0f0f0f0fu, spread4((h >> 2u) & 0x3333u)),
                     q6s(l1 & 0x0f0f0f0fu, spread4((h >> 16u) & 0x3333u)), q6s((l1 >> 4u) & 0x0f0f0f0fu, spread4((h >> 18u) & 0x3333u)));
}
fn wsd(base: u32, g: u32) -> f32 {
  let b = base + (g >> 4u) * 53u;
  let gg = g & 15u;
  let sw = ${name}[b + 48u + (gg >> 2u)];
  return bitcast<f32>(${name}[b + 52u]) * f32(extractBits(bitcast<i32>(sw), (gg & 3u) * 8u, 8u));
}
// X of a group (4 vec4 in element order) in wqi's column order
fn xperm(a: vec4<f32>, b: vec4<f32>, c: vec4<f32>, d: vec4<f32>) -> mat4x4<f32> {
  return mat4x4<f32>(vec4<f32>(a.x, a.z, b.x, b.z), vec4<f32>(a.y, a.w, b.y, b.w), vec4<f32>(c.x, c.z, d.x, d.z), vec4<f32>(c.y, c.w, d.y, d.w));
}`;
	if (fmt === 'q8')
		return /* wgsl */ `
fn i8x4(w: u32) -> vec4<f32> {
  let x = bitcast<i32>(w);
  return vec4<f32>(vec4<i32>(extractBits(x, 0u, 8u), extractBits(x, 8u, 8u), extractBits(x, 16u, 8u), extractBits(x, 24u, 8u)));
}
fn wqi(base: u32, g: u32) -> mat4x4<f32> {
  let o = base + g * 4u;
  return mat4x4<f32>(i8x4(${name}[o]), i8x4(${name}[o + 1u]), i8x4(${name}[o + 2u]), i8x4(${name}[o + 3u]));
}
// block g / 2's scale: half (g / 2) & 1 of word g / 4 after the row's values
fn wsd(base: u32, g: u32) -> f32 {
  return unpack2x16float(${name}[base + (${K} >> 2u) + (g >> 2u)])[(g >> 1u) & 1u];
}
fn xperm(a: vec4<f32>, b: vec4<f32>, c: vec4<f32>, d: vec4<f32>) -> mat4x4<f32> { return mat4x4<f32>(a, b, c, d); }`;
	return /* wgsl */ `
fn wv(o: u32) -> vec4<f32> {
  return bitcast<vec4<f32>>(vec4<u32>(${name}[o], ${name}[o + 1u], ${name}[o + 2u], ${name}[o + 3u]));
}
fn wqi(base: u32, g: u32) -> mat4x4<f32> {
  let o = base + g * 16u;
  return mat4x4<f32>(wv(o), wv(o + 4u), wv(o + 8u), wv(o + 12u));
}
fn wsd(base: u32, g: u32) -> f32 { return 1.0; }
fn xperm(a: vec4<f32>, b: vec4<f32>, c: vec4<f32>, d: vec4<f32>) -> mat4x4<f32> { return mat4x4<f32>(a, b, c, d); }`;
}

// ---------------------------------------------------------------------------------- repack

/**
 * GGUF block bytes -> engine format. One thread per block (q6k), per pair of blocks of a row
 * (q8: P.pad0 blocks a row, P.pad1 words a row) or per word pair (f16/bf16).
 */
export function repackKernel(src: 'q6k' | 'q8' | 'f16' | 'bf16'): string {
	return cached(`repack ${src}`, () => repackSource(src));
}
function repackSource(src: 'q6k' | 'q8' | 'f16' | 'bf16'): string {
	const head = /* wgsl */ `
@group(0) @binding(0) var<storage, read> R: array<u32>;
@group(0) @binding(1) var<storage, read_write> D: array<u32>;
struct P { n: u32, dst: u32, pad0: u32, pad1: u32 }
@group(0) @binding(2) var<uniform> pr: P;
fn byte(i: u32) -> u32 { return (R[i >> 2u] >> ((i & 3u) * 8u)) & 255u; }
fn half16(i: u32) -> u32 { return byte(i) | (byte(i + 1u) << 8u); }
`;
	if (src === 'q6k')
		return (
			head +
			/* wgsl */ `
@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) gid: vec3<u32>, @builtin(num_workgroups) nw: vec3<u32>) {
  let blk = gid.x + gid.y * nw.x * 64u;
  if (blk >= pr.n) { return; }
  let s = blk * 210u;
  let o = pr.dst + blk * 53u;
  // nibbles and high bits in element order
  for (var w = 0u; w < 32u; w++) {
    var lo = 0u;
    for (var i = 0u; i < 8u; i++) {
      let e = w * 8u + i;
      let n = e >> 7u; let j = (e >> 5u) & 3u; let l = e & 31u;
      let qlb = byte(s + n * 64u + l + (j & 1u) * 32u);
      let nib = select(qlb & 15u, qlb >> 4u, (j >> 1u) == 1u);
      lo |= nib << (4u * i);
    }
    D[o + w] = lo;
  }
  for (var w = 0u; w < 16u; w++) {
    var hi = 0u;
    for (var i = 0u; i < 16u; i++) {
      let e = w * 16u + i;
      let n = e >> 7u; let j = (e >> 5u) & 3u; let l = e & 31u;
      let qhb = byte(s + 128u + n * 32u + l);
      hi |= ((qhb >> (2u * j)) & 3u) << (2u * i);
    }
    D[o + 32u + w] = hi;
  }
  for (var w = 0u; w < 4u; w++) {
    D[o + 48u + w] = byte(s + 192u + 4u * w) | (byte(s + 193u + 4u * w) << 8u) | (byte(s + 194u + 4u * w) << 16u) | (byte(s + 195u + 4u * w) << 24u);
  }
  D[o + 52u] = bitcast<u32>(unpack2x16float(half16(s + 208u)).x);
}`
		);
	if (src === 'q8')
		return (
			head +
			/* wgsl */ `
@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) gid: vec3<u32>, @builtin(num_workgroups) nw: vec3<u32>) {
  let i = gid.x + gid.y * nw.x * 64u;
  if (i >= pr.n) { return; }
  let bpr = pr.pad0;
  let pairs = (bpr + 1u) / 2u;
  let row = i / pairs;
  let k = i - row * pairs;
  let o = pr.dst + row * pr.pad1;
  var sc = 0u;
  for (var h = 0u; h < 2u; h++) {
    let blk = 2u * k + h;
    if (blk < bpr) {
      let s = (row * bpr + blk) * 34u;
      for (var w = 0u; w < 8u; w++) {
        let b = s + 2u + 4u * w;
        D[o + blk * 8u + w] = byte(b) | (byte(b + 1u) << 8u) | (byte(b + 2u) << 16u) | (byte(b + 3u) << 24u);
      }
      sc |= half16(s) << (16u * h);
    }
  }
  D[o + bpr * 8u + k] = sc;
}`
		);
	// f16 / bf16 -> f32, one thread per source word (two values)
	return (
		head +
		/* wgsl */ `
@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) gid: vec3<u32>, @builtin(num_workgroups) nw: vec3<u32>) {
  let i = gid.x + gid.y * nw.x * 64u;
  if (i >= pr.n) { return; }
  let w = R[i];
  ${
		src === 'f16'
			? 'let v = unpack2x16float(w); D[pr.dst + 2u * i] = bitcast<u32>(v.x); D[pr.dst + 2u * i + 1u] = bitcast<u32>(v.y);'
			: 'D[pr.dst + 2u * i] = w << 16u; D[pr.dst + 2u * i + 1u] = w & 0xffff0000u;'
	}
}`
	);
}

// ---------------------------------------------------------------------------------- matmul

// Shared uniform of the matmul kernels:
//   Y[yoff + m*ldy + ycol + n] (+)= sum_k X[xoff + m*ldx + k] * W[wrow + n][k] (+ bias[ycol + n])
//   flags: 1 = add bias, 2 = accumulate into Y
const mmParams = (gain = false) => /* wgsl */ `
struct P { M: u32, N: u32, K: u32, rw: u32, ldx: u32, ldy: u32, xoff: u32, yoff: u32, ycol: u32, flags: u32, wrow: u32, p1: u32 }
@group(0) @binding(0) var<storage, read> W: array<u32>;
@group(0) @binding(1) var<storage, read> X: array<vec4<f32>>;
@group(0) @binding(2) var<storage, read_write> Y: array<f32>;
@group(0) @binding(3) var<storage, read> Bias: array<f32>;
${gain ? '@group(0) @binding(4) var<storage, read> Gn: array<vec4<f32>>;\n@group(0) @binding(5) var<uniform> pr: P;' : '@group(0) @binding(4) var<uniform> pr: P;'}
fn store(m: u32, n: u32, v: f32) {
  let i = pr.yoff + m * pr.ldy + pr.ycol + n;
  var r = v;
  if ((pr.flags & 1u) != 0u) { r += Bias[pr.ycol + n]; }
  if ((pr.flags & 2u) != 0u) { r += Y[i]; }
  Y[i] = r;
}
`;
const MM_PARAMS = mmParams();

/**
 * Matrix-vector product for a few activation rows (decode). 256 threads = 8 output rows x 32
 * lanes; each lane walks 16-element groups of its row and the lanes reduce.
 */
/** GEMV tuning: groups fetched per lane per iteration, and lanes per output row. */
export const GEMV_TUNE = { unroll: 1, lanes: 32, xshared: false };
/** Floats of X a GEMV workgroup may stage in shared memory (M * K). */
export const GEMV_XS_MAX = 6144;

/**
 * GEMV input modes: 'plain' reads X; 'norm' applies RMSNorm on the fly (each workgroup computes
 * the row scales; Gn holds the norm weight, eps in p1 as f32 bits); 'swiglu' reads X = [gate | up]
 * of width 2K and multiplies silu(gate) * up.
 */
export type GemvMode = 'plain' | 'norm' | 'swiglu';

export function gemvKernel(
	fmt: WFormat,
	rows: number,
	subgroups: boolean,
	unroll = GEMV_TUNE.unroll,
	lanes = GEMV_TUNE.lanes,
	mode: GemvMode = 'plain',
	/** K of the call when X is staged in shared memory (rows * K <= GEMV_XS_MAX), else 0. */
	xsK = 0
): string {
	return cached(`gemv ${fmt} ${rows} ${subgroups} ${unroll} ${lanes} ${mode} ${xsK}`, () =>
		gemvSource(fmt, rows, subgroups, unroll, lanes, mode, xsK)
	);
}
function gemvSource(
	fmt: WFormat,
	rows: number,
	subgroups: boolean,
	unroll: number,
	lanes: number,
	mode: GemvMode,
	xsK: number
): string {
	const xs = mode === 'plain' && xsK > 0;
	const xv = (m: number, g: string, i: number) =>
		xs
			? `XS[${(m * xsK) / 4}u + ${g} * 4u + ${i}u]`
			: mode === 'swiglu'
				? `swi(X[(pr.xoff + ${m}u * pr.ldx) / 4u + ${g} * 4u + ${i}u], X[(pr.xoff + ${m}u * pr.ldx + pr.K) / 4u + ${g} * 4u + ${i}u])`
				: `X[(pr.xoff + ${m}u * pr.ldx) / 4u + ${g} * 4u + ${i}u]`;
	const stage = xs
		? `  for (var e = li; e < ${(rows * xsK) / 4}u; e += 256u) {
    let m = e / ${xsK / 4}u;
    XS[e] = X[(pr.xoff + m * pr.ldx) / 4u + e - m * ${xsK / 4}u];
  }
  workgroupBarrier();`
		: '';
	const dots = (w: string, m: number, g: string) =>
		`acc${m} += dot(${w}[0], ${xv(m, g, 0)}) + dot(${w}[1], ${xv(m, g, 1)}) + dot(${w}[2], ${xv(m, g, 2)}) + dot(${w}[3], ${xv(m, g, 3)});`;
	const fetch = (name: string, g: string) =>
		mode === 'norm'
			? `let ${name}r = wq(base, ${g});
      let ${name} = mat4x4<f32>(${name}r[0] * Gn[${g} * 4u], ${name}r[1] * Gn[${g} * 4u + 1u], ${name}r[2] * Gn[${g} * 4u + 2u], ${name}r[3] * Gn[${g} * 4u + 3u]);`
			: `let ${name} = wq(base, ${g});`;
	const prologue =
		mode === 'norm'
			? U(
					rows,
					(m) => `  {
    var s = 0.0;
    for (var k = li; k < pr.K / 4u; k += 256u) { let v = X[(pr.xoff + ${m}u * pr.ldx) / 4u + k]; s += dot(v, v); }
    red[li] = s;
  }
  workgroupBarrier();
  for (var st = 128u; st > 0u; st >>= 1u) {
    if (li < st) { red[li] += red[li + st]; }
    workgroupBarrier();
  }
  let scl${m} = inverseSqrt(red[0] / f32(pr.K) + bitcast<f32>(pr.p1));
  workgroupBarrier();`
				)
			: '';
	const scale = mode === 'norm' ? U(rows, (m) => `  acc${m} *= scl${m};`) : '';
	const perWg = 256 / lanes;
	const sh = Math.log2(lanes);
	// lanes of a row are consecutive invocations: with 32 they are one subgroup (subgroupAdd),
	// with fewer a butterfly of shuffles stays inside the row
	const reduce = subgroups
		? U(rows, (m) => {
				const steps = U(sh, (k) => `    a${m} += subgroupShuffleXor(a${m}, ${lanes >> (k + 1)}u);`);
				return lanes === 32
					? `  { let s = subgroupAdd(acc${m}); if (lane == 0u && n < pr.N) { store(${m}u, n, s); } }`
					: `  { var a${m} = acc${m};\n${steps}\n    if (lane == 0u && n < pr.N) { store(${m}u, n, a${m}); } }`;
			})
		: U(
				rows,
				(m) => `  red[li] = acc${m};
  workgroupBarrier();
  for (var s = ${lanes / 2}u; s > 0u; s >>= 1u) {
    if (lane < s) { red[li] += red[li + s]; }
    workgroupBarrier();
  }
  if (lane == 0u && n < pr.N) { store(${m}u, n, red[li]); }
  workgroupBarrier();`
			);
	return /* wgsl */ `${subgroups ? 'enable subgroups;' : ''}
${mmParams(mode === 'norm')}
${wfetch(fmt)}
fn swi(g: vec4<f32>, u: vec4<f32>) -> vec4<f32> { return g / (vec4<f32>(1.0) + exp(-g)) * u; }
var<workgroup> red: array<f32, 256>;
${xs ? `var<workgroup> XS: array<vec4<f32>, ${(rows * xsK) / 4}>;` : ''}
@compute @workgroup_size(256)
fn main(@builtin(workgroup_id) wid: vec3<u32>, @builtin(num_workgroups) nw: vec3<u32>, @builtin(local_invocation_index) li: u32) {
  let lane = li & ${lanes - 1}u;
  let n = (wid.x + wid.y * nw.x) * ${perWg}u + (li >> ${sh}u);
${prologue}
${stage}
${U(rows, (m) => `  var acc${m} = 0.0;`)}
  if (n < pr.N) {
    let base = (n + pr.wrow) * pr.rw;
    let G = pr.K >> 4u;
    var g = lane;
    for (; g + ${lanes * (unroll - 1)}u < G; g += ${lanes * unroll}u) {
${U(unroll, (u) => `      ${fetch(`w${u}`, `(g + ${lanes * u}u)`)}`)}
${U(unroll, (u) => U(rows, (m) => `      ${dots(`w${u}`, m, `(g + ${lanes * u}u)`)}`))}
    }
    for (; g < G; g += ${lanes}u) {
      ${fetch('w', 'g')}
${U(rows, (m) => `      ${dots('w', m, 'g')}`)}
    }
  }
${scale}
${reduce}
}`;
}

/**
 * Fast mode's GEMV (PERF O3): 256 threads = 8 groups of 32 lanes, each group `R` consecutive
 * output rows, so a lane's X loads of a 16-element group serve all R rows. Weights unpack to
 * integers (wqi) and the group's scale is applied once to their dot product (wsd): one rounding
 * of the order the exact GEMV uses differs (~1e-7 relative). Lanes reduce with subgroupAdd
 * (`sg` 'add': subgroups of exactly 32), a 32-lane xor butterfly ('xor': subgroups of at least
 * 32 with lanes in invocation order) or shared memory ('none').
 */
/** Activation rows the fast GEMV takes; above, R would be 1 (no X reuse): the exact GEMV. */
export const GEMV_FAST_MAX = 4;
/**
 * Output rows a lane group of the fast GEMV takes for M activation rows and N outputs: 4 at one
 * or two streams, 2 at three or four, halved until the call has at least 128 workgroups (wide
 * GPUs stay busy on the 2048-output matrices). A row's arithmetic does not depend on R.
 */
export function gemvFastRows(M: number, N: number): number {
	let R = M <= 2 ? 4 : 2;
	while (R > 1 && Math.ceil(N / (8 * R)) < 128) R >>= 1;
	return R;
}
export function gemvFastKernel(
	fmt: WFormat,
	M: number,
	R: number,
	sg: 'add' | 'xor' | 'none'
): string {
	return cached(`gemvfast ${fmt} ${M} ${R} ${sg}`, () => gemvFastSource(fmt, M, R, sg));
}
function gemvFastSource(fmt: WFormat, M: number, R: number, sg: 'add' | 'xor' | 'none'): string {
	const V = M * R;
	const id = (m: number, r: number) => `${m}_${r}`;
	const reduce =
		sg === 'none'
			? `${U(M, (m) => U(R, (r) => `  red[${(m * R + r) * 256}u + li] = acc${id(m, r)};`))}
  workgroupBarrier();
  for (var s = 16u; s > 0u; s >>= 1u) {
    if (lane < s) {
${U(V, (v) => `      red[${v * 256}u + li] += red[${v * 256}u + li + s];`)}
    }
    workgroupBarrier();
  }
  if (lane == 0u) {
${U(M, (m) => U(R, (r) => `    if (n0 + ${r}u < pr.N) { store(${m}u, n0 + ${r}u, red[${(m * R + r) * 256}u + li]); }`))}
  }`
			: `${U(M, (m) =>
					U(R, (r) =>
						sg === 'add'
							? `  let s${id(m, r)} = subgroupAdd(acc${id(m, r)});`
							: `  var s${id(m, r)} = acc${id(m, r)};
${U(5, (k) => `  s${id(m, r)} += subgroupShuffleXor(s${id(m, r)}, ${16 >> k}u);`)}`
					)
				)}
  if (lane == 0u) {
${U(M, (m) => U(R, (r) => `    if (n0 + ${r}u < pr.N) { store(${m}u, n0 + ${r}u, s${id(m, r)}); }`))}
  }`;
	return /* wgsl */ `${sg === 'none' ? '' : 'enable subgroups;'}
${MM_PARAMS}
${wfetchFast(fmt)}
${sg === 'none' ? `var<workgroup> red: array<f32, ${256 * V}>;` : ''}
@compute @workgroup_size(256)
fn main(@builtin(workgroup_id) wid: vec3<u32>, @builtin(num_workgroups) nw: vec3<u32>, @builtin(local_invocation_index) li: u32) {
  let lane = li & 31u;
  let n0 = ((wid.x + wid.y * nw.x) * 8u + (li >> 5u)) * ${R}u;
${U(M, (m) => U(R, (r) => `  var acc${id(m, r)} = 0.0;`))}
  let G = pr.K >> 4u;
  for (var g = lane; g < G; g += 32u) {
${U(
	M,
	(m) => `    let xb${m} = (pr.xoff + ${m}u * pr.ldx) / 4u + g * 4u;
    let x${m} = xperm(X[xb${m}], X[xb${m} + 1u], X[xb${m} + 2u], X[xb${m} + 3u]);`
)}
${U(
	R,
	// rows past N read the last row (no branch between the R rows' loads); only real rows store
	(r) => `    {
      let base = (min(n0 + ${r}u, pr.N - 1u) + pr.wrow) * pr.rw;
      let w = wqi(base, g);
      let d = wsd(base, g);
${U(M, (m) => `      acc${id(m, r)} += (dot(w[0], x${m}[0]) + dot(w[1], x${m}[1]) + dot(w[2], x${m}[2]) + dot(w[3], x${m}[3])) * d;`)}
    }`
)}
  }
${reduce}
}`;
}

export interface GemmShape {
	BM: number;
	BN: number;
	TM: number;
	TN: number;
	BK: number;
}
export const GEMM_SHAPE: GemmShape = { BM: 128, BN: 64, TM: 8, TN: 4, BK: 32 };
/** The smaller tile: grids too small to fill the GPU, and devices with < 27,648 B of shared memory. */
export const GEMM_SMALL: GemmShape = { BM: 64, BN: 64, TM: 4, TN: 4, BK: 32 };
/**
 * Fast mode's tile (PERF O4): 128 outputs wide, so X (f32) is read from L2 half as often as with
 * GEMM_SHAPE for a little more weight traffic (~6.6 bits a weight), and all 256 threads
 * dequantize a group each K step. Same shared memory as GEMM_SHAPE.
 */
export const GEMM_FAST: GemmShape = { BM: 64, BN: 128, TM: 4, TN: 8, BK: 32 };

/** Workgroup memory of a GEMM / conv tile: both tiles of (BK/4 + 1) vec4 per row. */
export function gemmBytes(sh: GemmShape): number {
	return (sh.BM + sh.BN) * (sh.BK / 4 + 1) * 16;
}

/**
 * Workgroup memory (bytes) of the kernels that need the most; init() checks the device against
 * them and the engine picks the attention kernel and tiles that fit. The attention figures are
 * those of the unswizzled tiles (the swizzled kernels use 31,744 / 22,272 / 26,880 bytes): they
 * stay the selection thresholds, so every device keeps the kernel (and the bits) it had.
 */
export const WG_BYTES = {
	flashSG64: 32768,
	flashF16x64: 32000,
	flashF16x32: 22528,
	flashF32: 27328,
	gemmSmall: 18432
};

/** The least workgroup memory the engine runs with: the smallest attention kernel it can use. */
export function minWorkgroupBytes(f16: boolean): number {
	return Math.max(WG_BYTES.gemmSmall, f16 ? WG_BYTES.flashF16x32 : WG_BYTES.flashF32);
}

/**
 * Tiled matrix product for many activation rows (prefill, NAR): a BM (rows) x BN (outputs) tile
 * per workgroup of 256 threads, each owning TM x TN outputs, K steps of BK. Weights are
 * dequantized into shared memory. Shared tiles are k-contiguous rows of vec4 (padded by one vec4
 * against bank conflicts) and every thread writes whole vectors: a component store into a shared
 * vec4 is a racy read-modify-write on some backends. Thread (tx, ty) owns the strided rows
 * ty + (BM / TM) i and columns tx + (BN / TN) j, so the 16 column threads of a subgroup read 16
 * different Bs rows of distinct banks (contiguous blocks put them 4 rows apart: 8-way conflicts).
 */
export function gemmKernel(fmt: WFormat, sh: GemmShape = GEMM_SHAPE, fma = false): string {
	return cached(`gemm ${fmt} ${shapeKey(sh)} ${fma}`, () => gemmSource(fmt, sh, fma));
}

/**
 * The products of one shared-tile step: thread rows i < TM (vec4 `a` of 4 k each) times columns
 * j < TN (vec4 `b${j}`). Exact kernels: acc += vec4(dot(a, b..)) per column quad. Fast mode
 * (`fma`, PERF O4): the column quad's k components transposed in registers, then one vec4 FMA
 * per k (16 FMAs per 16 multiply-adds instead of 4 dots and an add); k still in order.
 */
function tileProducts(
	TM: number,
	TN: number,
	aExpr: (i: number) => string,
	acc: (i: number, q: number) => string,
	fma: boolean
): string {
	const nb = TN / 4;
	if (!fma)
		return U(
			TM,
			(i) => `      { let a = ${aExpr(i)};
${U(nb, (q) => `        ${acc(i, q)} += vec4<f32>(dot(a, b${4 * q}), dot(a, b${4 * q + 1}), dot(a, b${4 * q + 2}), dot(a, b${4 * q + 3}));`)} }`
		);
	return `${U(nb, (q) => U(4, (c) => `      let t${q}${XYZW[c]} = vec4<f32>(b${4 * q}.${XYZW[c]}, b${4 * q + 1}.${XYZW[c]}, b${4 * q + 2}.${XYZW[c]}, b${4 * q + 3}.${XYZW[c]});`))}
${U(
	TM,
	(i) => `      { let a = ${aExpr(i)};
${U(nb, (q) => `        ${acc(i, q)} = fma(vec4<f32>(a.w), t${q}w, fma(vec4<f32>(a.z), t${q}z, fma(vec4<f32>(a.y), t${q}y, fma(vec4<f32>(a.x), t${q}x, ${acc(i, q)}))));`)} }`
)}`;
}

function gemmSource(fmt: WFormat, sh: GemmShape, fma = false): string {
	const { BM, BN, TM, TN, BK } = sh;
	const P = BK / 4 + 1; // vec4 per shared row
	const tnx = BN / TN; // threads along n
	const tny = BM / TM; // threads along m
	if ((BM / TM) * tnx !== 256 || TN % 4) throw new Error('bad GEMM shape');
	const aPer = (BM * BK) / 4 / 256; // vec4 of A per thread
	const aVecRow = BK / 4;
	const bThreads = (BN * BK) / 16; // one 16-value group each
	const nb = TN / 4;
	// Software pipelining: the next K step's A vectors and dequantized weights are fetched into
	// registers before the current step's products, so their latency hides behind the math.
	return /* wgsl */ `
${MM_PARAMS}
${wfetch(fmt)}
var<workgroup> As: array<vec4<f32>, ${BM * P}>;
var<workgroup> Bs: array<vec4<f32>, ${BN * P}>;
@compute @workgroup_size(256)
fn main(@builtin(workgroup_id) wid: vec3<u32>, @builtin(local_invocation_index) li: u32) {
  let tx = li % ${tnx}u;
  let ty = li / ${tnx}u;
  let m0 = wid.y * ${BM}u;
  let n0 = wid.x * ${BN}u;
${U(TM, (i) => U(nb, (q) => `  var acc${i}_${q} = vec4<f32>(0.0);`))}
${U(
	aPer,
	(r) => `  let arow${r} = (li + ${r * 256}u) / ${aVecRow}u;
  let acol${r} = (li + ${r * 256}u) % ${aVecRow}u;
  let aok${r} = m0 + arow${r} < pr.M;
  let abase${r} = ((pr.xoff + (m0 + arow${r}) * pr.ldx) >> 2u) + acol${r};
  var areg${r} = vec4<f32>(0.0);
  if (aok${r}) { areg${r} = X[abase${r}]; }`
)}
  let br = li / ${BK / 16}u;
  let bg = li % ${BK / 16}u;
  let bok = li < ${bThreads}u && n0 + br < pr.N;
  let bbase = (n0 + br + pr.wrow) * pr.rw;
  var wreg = mat4x4<f32>();
  if (bok) { wreg = wq(bbase, bg); }
  for (var k0 = 0u; k0 < pr.K; k0 += ${BK}u) {
${U(aPer, (r) => `    As[arow${r} * ${P}u + acol${r}] = areg${r};`)}
    if (li < ${bThreads}u) {
      let o = br * ${P}u + bg * 4u;
      Bs[o] = wreg[0];
      Bs[o + 1u] = wreg[1];
      Bs[o + 2u] = wreg[2];
      Bs[o + 3u] = wreg[3];
    }
    workgroupBarrier();
    let kn = k0 + ${BK}u;
    if (kn < pr.K) {
${U(aPer, (r) => `      if (aok${r}) { areg${r} = X[abase${r} + (kn >> 2u)]; }`)}
      if (bok) { wreg = wq(bbase, (kn >> 4u) + bg); }
    }
    for (var kk = 0u; kk < ${BK / 4}u; kk++) {
${U(TN, (j) => `      let b${j} = Bs[(tx + ${tnx * j}u) * ${P}u + kk];`)}
${tileProducts(
	TM,
	TN,
	(i) => `As[(ty + ${tny * i}u) * ${P}u + kk]`,
	(i, q) => `acc${i}_${q}`,
	fma
)}
    }
    workgroupBarrier();
  }
${U(
	TM,
	(i) => `  { let m = m0 + ty + ${tny * i}u;
    if (m < pr.M) {
${U(TN, (j) => `      { let n = n0 + tx + ${tnx * j}u; if (n < pr.N) { store(m, n, acc${i}_${j >> 2}.${XYZW[j & 3]}); } }`)}
    } }`
)}
}`;
}

/** Workgroup memory of a half-tile GEMM: both tiles of (BK / 4 + 1) vec4<f16> a row. */
export function gemmHalfBytes(sh: GemmShape): number {
	return (sh.BM + sh.BN) * (sh.BK / 4 + 1) * 8;
}

/**
 * Fast mode's GEMM of the sound tower: gemmKernel's contract, grid, tiles and thread ownership,
 * with the arithmetic in f16. Both shared tiles are f16 (X clamped to the f16 range and rounded
 * as it is staged, the weights rounded as they are dequantized), and the products of a K step
 * (BK of them, k in order, by FMA) sum into f16 registers that go to the f32 sum after the step.
 * Apple's GPUs multiply-add f16 about 1.6 times as fast as f32, and the tiles take half the
 * shared memory (13,824 bytes for 128 x 64 x 32). Needs shader-f16.
 * Rounding: about 8e-4 relative an output (operands to 11 bits, 32 products summed in f16); a
 * row's sums depend on neither the tile nor the row chunk, only on BK. An f16 sum overflows past
 * 65,504: the sound tower's largest is 30 on songs and 84 on noise ten times too loud
 * (validate.ts halfRange, which reads them with `probe`).
 */
export function gemmHalfKernel(fmt: WFormat, sh: GemmShape, probe = false): string {
	return cached(`gemmhalf ${fmt} ${shapeKey(sh)} ${probe}`, () => gemmHalfSource(fmt, sh, probe));
}
/**
 * `probe` (debug): binding 4 holds atomic maxima, as f32 bits, at slot pr.p1: [2 p1] the largest
 * |f16 sum of a K step|, [2 p1 + 1] the largest |X| staged; the uniform moves to binding 5.
 */
function gemmHalfSource(fmt: WFormat, sh: GemmShape, probe: boolean): string {
	const { BM, BN, TM, TN, BK } = sh;
	const P = BK / 4 + 1; // vec4 per shared row
	const tnx = BN / TN; // threads along n
	const tny = BM / TM; // threads along m
	const aPer = (BM * BK) / 4 / 256; // vec4 of A per thread
	const aVecRow = BK / 4;
	const bThreads = (BN * BK) / 16; // one 16-value group each
	const nb = TN / 4;
	if (tny * tnx !== 256 || TN % 4 || !Number.isInteger(aPer) || bThreads > 256)
		throw new Error('bad GEMM shape');
	const xload = (r: number, idx: string) =>
		probe
			? `{ let xv = X[${idx}]; xmax = max(xmax, abs(xv)); areg${r} = half4(xv); }`
			: `{ areg${r} = half4(X[${idx}]); }`;
	const head = probe
		? MM_PARAMS.replace(
				'@group(0) @binding(4) var<uniform> pr: P;',
				'@group(0) @binding(4) var<storage, read_write> Cnt: array<atomic<u32>>;\n@group(0) @binding(5) var<uniform> pr: P;'
			)
		: MM_PARAMS;
	return /* wgsl */ `enable f16;
${head}
${wfetch(fmt)}
// the nearest f16, never an infinity (it would turn into NaN further on)
fn half4(v: vec4<f32>) -> vec4<f16> { return vec4<f16>(clamp(v, vec4<f32>(-65504.0), vec4<f32>(65504.0))); }
fn wh(base: u32, g: u32) -> mat4x4<f16> {
  let w = wq(base, g);
  return mat4x4<f16>(vec4<f16>(w[0]), vec4<f16>(w[1]), vec4<f16>(w[2]), vec4<f16>(w[3]));
}
var<workgroup> As: array<vec4<f16>, ${BM * P}>;
var<workgroup> Bs: array<vec4<f16>, ${BN * P}>;
@compute @workgroup_size(256)
fn main(@builtin(workgroup_id) wid: vec3<u32>, @builtin(local_invocation_index) li: u32) {
  let tx = li % ${tnx}u;
  let ty = li / ${tnx}u;
  let m0 = wid.y * ${BM}u;
  let n0 = wid.x * ${BN}u;
${U(TM, (i) => U(nb, (q) => `  var acc${i}_${q} = vec4<f32>(0.0);`))}
${probe ? '  var pmax = vec4<f16>(0.0);\n  var xmax = vec4<f32>(0.0);' : ''}
${U(
	aPer,
	(r) => `  let arow${r} = (li + ${r * 256}u) / ${aVecRow}u;
  let acol${r} = (li + ${r * 256}u) % ${aVecRow}u;
  let aok${r} = m0 + arow${r} < pr.M;
  let abase${r} = ((pr.xoff + (m0 + arow${r}) * pr.ldx) >> 2u) + acol${r};
  var areg${r} = vec4<f16>(0.0);
  if (aok${r}) ${xload(r, `abase${r}`)}`
)}
  let br = li / ${BK / 16}u;
  let bg = li % ${BK / 16}u;
  let bok = li < ${bThreads}u && n0 + br < pr.N;
  let bbase = (n0 + br + pr.wrow) * pr.rw;
  var wreg = mat4x4<f16>();
  if (bok) { wreg = wh(bbase, bg); }
  for (var k0 = 0u; k0 < pr.K; k0 += ${BK}u) {
${U(aPer, (r) => `    As[arow${r} * ${P}u + acol${r}] = areg${r};`)}
    if (li < ${bThreads}u) {
      let o = br * ${P}u + bg * 4u;
      Bs[o] = wreg[0];
      Bs[o + 1u] = wreg[1];
      Bs[o + 2u] = wreg[2];
      Bs[o + 3u] = wreg[3];
    }
    workgroupBarrier();
    let kn = k0 + ${BK}u;
    if (kn < pr.K) {
${U(aPer, (r) => `      if (aok${r}) ${xload(r, `abase${r} + (kn >> 2u)`)}`)}
      if (bok) { wreg = wh(bbase, (kn >> 4u) + bg); }
    }
    // this K step's products, in f16
${U(TM, (i) => U(nb, (q) => `    var part${i}_${q} = vec4<f16>(0.0);`))}
    for (var kk = 0u; kk < ${BK / 4}u; kk++) {
${U(TN, (j) => `      let b${j} = Bs[(tx + ${tnx * j}u) * ${P}u + kk];`)}
${U(nb, (q) => U(4, (c) => `      let t${q}${XYZW[c]} = vec4<f16>(b${4 * q}.${XYZW[c]}, b${4 * q + 1}.${XYZW[c]}, b${4 * q + 2}.${XYZW[c]}, b${4 * q + 3}.${XYZW[c]});`))}
${U(
	TM,
	(i) => `      { let a = As[(ty + ${tny * i}u) * ${P}u + kk];
${U(nb, (q) => `        part${i}_${q} = fma(vec4<f16>(a.w), t${q}w, fma(vec4<f16>(a.z), t${q}z, fma(vec4<f16>(a.y), t${q}y, fma(vec4<f16>(a.x), t${q}x, part${i}_${q}))));`)} }`
)}
    }
${probe ? U(TM, (i) => U(nb, (q) => `    pmax = max(pmax, abs(part${i}_${q}));`)) : ''}
${U(TM, (i) => U(nb, (q) => `    acc${i}_${q} += vec4<f32>(part${i}_${q});`))}
    workgroupBarrier();
  }
${U(
	TM,
	(i) => `  { let m = m0 + ty + ${tny * i}u;
    if (m < pr.M) {
${U(TN, (j) => `      { let n = n0 + tx + ${tnx * j}u; if (n < pr.N) { store(m, n, acc${i}_${j >> 2}.${XYZW[j & 3]}); } }`)}
    } }`
)}
${
	probe
		? `  atomicMax(&Cnt[2u * pr.p1], bitcast<u32>(f32(max(max(pmax.x, pmax.y), max(pmax.z, pmax.w)))));
  atomicMax(&Cnt[2u * pr.p1 + 1u], bitcast<u32>(max(max(xmax.x, xmax.y), max(xmax.z, xmax.w))));`
		: ''
}
}`;
}

// ---------------------------------------------------------------------------------- elementwise

/** y[r] = x[r] * rsqrt(mean(x[r]^2) + eps) * w, rows of width H (multiple of 4). */
export const RMSNORM = /* wgsl */ `
struct P { H: u32, ldx: u32, ldy: u32, xoff: u32, yoff: u32, eps: f32, p0: u32, p1: u32 }
@group(0) @binding(0) var<storage, read> X: array<f32>;
@group(0) @binding(1) var<storage, read> Wt: array<f32>;
@group(0) @binding(2) var<storage, read_write> Y: array<f32>;
@group(0) @binding(3) var<uniform> pr: P;
var<workgroup> red: array<f32, 256>;
@compute @workgroup_size(256)
fn main(@builtin(workgroup_id) wid: vec3<u32>, @builtin(num_workgroups) nw: vec3<u32>, @builtin(local_invocation_index) li: u32) {
  let r = wid.x + wid.y * nw.x;
  let xo = pr.xoff + r * pr.ldx;
  var s = 0.0;
  for (var i = li; i < pr.H; i += 256u) { let v = X[xo + i]; s += v * v; }
  red[li] = s;
  workgroupBarrier();
  for (var k = 128u; k > 0u; k >>= 1u) {
    if (li < k) { red[li] += red[li + k]; }
    workgroupBarrier();
  }
  let sc = inverseSqrt(red[0] / f32(pr.H) + pr.eps);
  let yo = pr.yoff + r * pr.ldy;
  for (var i = li; i < pr.H; i += 256u) { Y[yo + i] = X[xo + i] * sc * Wt[i]; }
}`;

/**
 * Per-head QK-norm + NEOX RoPE of a fused QKV row block [S, 4096] (q 16x128 | k 8x128 | v 8x128).
 * Token i of the block is token ioff + i of the call: its rope row, its Info entry and its Q row.
 * Q goes to Qo [., 16, 128] f32; K and V are written as f16 pairs into a head-major cache:
 * word (base + h*hstride + row) * 64 + d/2, with (base, row) = Info[ioff + i].
 * One workgroup of 64 threads per (token, head slot); thread t holds dims t and t+64.
 */
export const QKNORM_ROPE = /* wgsl */ `
struct P { S: u32, ldx: u32, xoff: u32, hstride: u32, eps: f32, ioff: u32, p0: u32, p1: u32 }
@group(0) @binding(0) var<storage, read> X: array<f32>;
@group(0) @binding(1) var<storage, read> QN: array<f32>;
@group(0) @binding(2) var<storage, read> KN: array<f32>;
@group(0) @binding(3) var<storage, read> Rope: array<f32>;
@group(0) @binding(4) var<storage, read> Info: array<u32>;
@group(0) @binding(5) var<storage, read_write> Qo: array<f32>;
@group(0) @binding(6) var<storage, read_write> Kc: array<u32>;
@group(0) @binding(7) var<storage, read_write> Vc: array<u32>;
@group(0) @binding(8) var<uniform> pr: P;
var<workgroup> red: array<f32, 64>;
var<workgroup> outv: array<f32, 128>;
@compute @workgroup_size(64)
fn main(@builtin(workgroup_id) wid: vec3<u32>, @builtin(local_invocation_index) t: u32) {
  let i = wid.y;
  let hs = wid.x;
  let xo = pr.xoff + i * pr.ldx + hs * 128u;
  var x0 = X[xo + t];
  var x1 = X[xo + t + 64u];
  if (hs < 24u) {
    red[t] = x0 * x0 + x1 * x1;
    workgroupBarrier();
    for (var k = 32u; k > 0u; k >>= 1u) {
      if (t < k) { red[t] += red[t + k]; }
      workgroupBarrier();
    }
    let sc = inverseSqrt(red[0] / 128.0 + pr.eps);
    var w0 = 0.0; var w1 = 0.0;
    if (hs < 16u) { w0 = QN[t]; w1 = QN[t + 64u]; } else { w0 = KN[t]; w1 = KN[t + 64u]; }
    let y0 = x0 * sc * w0;
    let y1 = x1 * sc * w1;
    let ro = ((pr.ioff + i) * 64u + t) * 2u;
    let c = Rope[ro];
    let s = Rope[ro + 1u];
    x0 = y0 * c - y1 * s;
    x1 = y1 * c + y0 * s;
  }
  if (hs < 16u) {
    let qo = (pr.ioff + i) * 2048u + hs * 128u;
    Qo[qo + t] = x0;
    Qo[qo + t + 64u] = x1;
    return;
  }
  outv[t] = x0;
  outv[t + 64u] = x1;
  workgroupBarrier();
  let h = (hs - 16u) & 7u;
  let ii = pr.ioff + i;
  let w = (Info[2u * ii] + h * pr.hstride + Info[2u * ii + 1u]) * 64u + t;
  // pack2x16float of a value outside the f16 range is unspecified: clamp like yue2.cpp's clamp_fp16
  let v = pack2x16float(clamp(vec2<f32>(outv[2u * t], outv[2u * t + 1u]), vec2<f32>(-65504.0), vec2<f32>(65504.0)));
  if (hs < 24u) { Kc[w] = v; } else { Vc[w] = v; }
}`;

/** In place y = silu(y) over n floats. */
export const SILU = /* wgsl */ `
struct P { n: u32, p0: u32, p1: u32, p2: u32 }
@group(0) @binding(0) var<storage, read_write> Y: array<f32>;
@group(0) @binding(1) var<uniform> pr: P;
@compute @workgroup_size(256)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let i = gid.x;
  if (i >= pr.n) { return; }
  let v = Y[i];
  Y[i] = v / (1.0 + exp(-v));
}`;

/**
 * y[m, i] = silu(x[m, i]) * x[m, N + i] for x [M, 2N], N % 4 = 0: four columns a thread (vec4
 * loads and stores; the same arithmetic per element).
 */
export const SWIGLU = /* wgsl */ `
struct P { M: u32, N: u32, p0: u32, p1: u32 }
@group(0) @binding(0) var<storage, read> X: array<vec4<f32>>;
@group(0) @binding(1) var<storage, read_write> Y: array<vec4<f32>>;
@group(0) @binding(2) var<uniform> pr: P;
@compute @workgroup_size(256)
fn main(@builtin(global_invocation_id) gid: vec3<u32>, @builtin(num_workgroups) nw: vec3<u32>) {
  let n4 = pr.N / 4u;
  let idx = gid.x + gid.y * nw.x * 256u;
  if (idx >= pr.M * n4) { return; }
  let m = idx / n4;
  let i = idx - m * n4;
  let g = X[m * 2u * n4 + i];
  let u = X[m * 2u * n4 + n4 + i];
  Y[idx] = g / (1.0 + exp(-g)) * u;
}`;

/** Embedding gather: Y[i, :] = dequant(W[ids[i] - row0, :]) for ids inside this part. */
export function embedKernel(fmt: WFormat): string {
	return cached(`embed ${fmt}`, () => embedSource(fmt));
}
function embedSource(fmt: WFormat): string {
	return /* wgsl */ `
struct P { H: u32, rw: u32, row0: u32, rows: u32 }
@group(0) @binding(0) var<storage, read> W: array<u32>;
@group(0) @binding(1) var<storage, read> Ids: array<u32>;
@group(0) @binding(2) var<storage, read_write> Y: array<vec4<f32>>;
@group(0) @binding(3) var<uniform> pr: P;
${wfetch(fmt, 'W', 'pr.H')}
@compute @workgroup_size(128)
fn main(@builtin(workgroup_id) wid: vec3<u32>, @builtin(local_invocation_index) t: u32) {
  let i = wid.x;
  let id = Ids[i];
  if (id < pr.row0 || id >= pr.row0 + pr.rows) { return; }
  let base = (id - pr.row0) * pr.rw;
  for (var g = t; g < pr.H / 16u; g += 128u) {
    let w = wq(base, g);
    let o = (i * pr.H) / 4u + g * 4u;
    Y[o] = w[0]; Y[o + 1u] = w[1]; Y[o + 2u] = w[2]; Y[o + 3u] = w[3];
  }
}`;
}

/** Y[r, :] += A[r % arows, :] (+ B[r, :]) over rows of width H: broadcast adds of the NAR input. */
export const ADD_ROWS = /* wgsl */ `
struct P { R: u32, H: u32, arows: u32, useb: u32 }
@group(0) @binding(0) var<storage, read> A: array<f32>;
@group(0) @binding(1) var<storage, read> B: array<f32>;
@group(0) @binding(2) var<storage, read_write> Y: array<f32>;
@group(0) @binding(3) var<uniform> pr: P;
@compute @workgroup_size(256)
fn main(@builtin(global_invocation_id) gid: vec3<u32>, @builtin(num_workgroups) nw: vec3<u32>) {
  let idx = gid.x + gid.y * nw.x * 256u;
  if (idx >= pr.R * pr.H) { return; }
  let r = idx / pr.H;
  let c = idx - r * pr.H;
  var v = Y[idx] + A[(r % pr.arows) * pr.H + c];
  if (pr.useb != 0u) { v += B[idx]; }
  Y[idx] = v;
}`;

// ---------------------------------------------------------------------------------- attention

/**
 * Decode attention, split over key chunks (flash-decoding). One query per set; Info[2i] = cache
 * base (in rows) of the query's set, Info[2i+1] = its row (keys 0..row inclusive).
 * Grid (chunks of 128 keys, 8 kv heads, queries); each workgroup handles both q heads of its kv
 * head. Scores: one key per thread (vec4 loads of its row). P V: 4 key groups x 32 lanes of 4
 * dims, reduced through shared memory. Writes [max, sum, o[128]] per (query, q head, chunk).
 */
export const DECODE_CHUNK = 128;
export const ATTN_DECODE = /* wgsl */ `
struct P { chunk: u32, nchunks: u32, hstride: u32, scale: f32 }
@group(0) @binding(0) var<storage, read> Q: array<vec4<f32>>;
@group(0) @binding(1) var<storage, read> Kc: array<vec4<u32>>;
@group(0) @binding(2) var<storage, read> Vc: array<vec2<u32>>;
@group(0) @binding(3) var<storage, read> Info: array<u32>;
@group(0) @binding(4) var<storage, read_write> Part: array<f32>;
@group(0) @binding(5) var<uniform> pr: P;
var<workgroup> qs: array<vec4<f32>, 64>;
var<workgroup> sc: array<f32, 256>;
var<workgroup> red: array<f32, 256>;
var<workgroup> osum: array<vec4<f32>, 256>;
fn h8(w: vec4<u32>, o: u32) -> mat2x4<f32> {
  // 8 dims (two vec4) of one 16-byte K chunk
  return mat2x4<f32>(vec4<f32>(unpack2x16float(w.x), unpack2x16float(w.y)), vec4<f32>(unpack2x16float(w.z), unpack2x16float(w.w)));
}
@compute @workgroup_size(128)
fn main(@builtin(workgroup_id) wid: vec3<u32>, @builtin(local_invocation_index) t: u32) {
  let c = wid.x;
  let h = wid.y;
  let i = wid.z;
  let base = Info[2u * i] + h * pr.hstride;
  let len = Info[2u * i + 1u] + 1u;
  let k0 = c * 128u;
  let k1 = min(len, k0 + 128u);
  let pidx = ((i * 16u + 2u * h) * pr.nchunks + c) * 130u;
  let pidx1 = ((i * 16u + 2u * h + 1u) * pr.nchunks + c) * 130u;
  if (k0 >= len) {
    // an empty chunk still writes all of its slot: stale outputs (Inf, NaN) must never reach the combine
    if (t == 0u) { Part[pidx] = -3.0e38; Part[pidx + 1u] = 0.0; Part[pidx1] = -3.0e38; Part[pidx1 + 1u] = 0.0; }
    Part[pidx + 2u + t] = 0.0;
    Part[pidx1 + 2u + t] = 0.0;
    return;
  }
  if (t < 64u) { qs[t] = Q[i * 512u + 2u * h * 32u + t] * pr.scale; }
  workgroupBarrier();
  let j = k0 + t;
  var s0 = -3.0e38;
  var s1 = -3.0e38;
  if (j < k1) {
    s0 = 0.0;
    s1 = 0.0;
    let ko = (base + j) * 16u;
    for (var d = 0u; d < 16u; d++) {
      let k = h8(Kc[ko + d], 0u);
      s0 += dot(qs[2u * d], k[0]) + dot(qs[2u * d + 1u], k[1]);
      s1 += dot(qs[32u + 2u * d], k[0]) + dot(qs[32u + 2u * d + 1u], k[1]);
    }
  }
  red[t] = s0;
  red[128u + t] = s1;
  workgroupBarrier();
  for (var k = 64u; k > 0u; k >>= 1u) {
    if (t < k) { red[t] = max(red[t], red[t + k]); red[128u + t] = max(red[128u + t], red[128u + t + k]); }
    workgroupBarrier();
  }
  let m0 = red[0];
  let m1 = red[128];
  workgroupBarrier();
  var p0 = 0.0;
  var p1 = 0.0;
  if (j < k1) { p0 = exp(s0 - m0); p1 = exp(s1 - m1); }
  sc[t] = p0;
  sc[128u + t] = p1;
  red[t] = p0;
  red[128u + t] = p1;
  workgroupBarrier();
  for (var k = 64u; k > 0u; k >>= 1u) {
    if (t < k) { red[t] += red[t + k]; red[128u + t] += red[128u + t + k]; }
    workgroupBarrier();
  }
  // P V: key group kg = t >> 5 takes keys kg, kg+4, ...; lane l = t & 31 holds dims 4l..4l+3
  let kg = t >> 5u;
  let l = t & 31u;
  var o0 = vec4<f32>(0.0);
  var o1 = vec4<f32>(0.0);
  for (var jj = kg; jj < k1 - k0; jj += 4u) {
    let w = Vc[(base + k0 + jj) * 32u + l];
    let v = vec4<f32>(unpack2x16float(w.x), unpack2x16float(w.y));
    o0 += sc[jj] * v;
    o1 += sc[128u + jj] * v;
  }
  osum[t] = o0;
  osum[128u + t] = o1;
  workgroupBarrier();
  if (t < 64u) {
    let hh = t >> 5u;
    let ob = hh * 128u + l;
    let o = osum[ob] + osum[ob + 32u] + osum[ob + 64u] + osum[ob + 96u];
    let po = select(pidx, pidx1, hh == 1u);
    Part[po + 2u + 4u * l] = o.x;
    Part[po + 3u + 4u * l] = o.y;
    Part[po + 4u + 4u * l] = o.z;
    Part[po + 5u + 4u * l] = o.w;
  }
  if (t == 0u) { Part[pidx] = m0; Part[pidx + 1u] = red[0]; Part[pidx1] = m1; Part[pidx1 + 1u] = red[128]; }
}`;

/** Combine the chunks of ATTN_DECODE: Y[i, qh*128 + d]. Grid (16 heads, queries). */
export const ATTN_COMBINE = /* wgsl */ `
struct P { nchunks: u32, p0: u32, p1: u32, p2: u32 }
@group(0) @binding(0) var<storage, read> Part: array<f32>;
@group(0) @binding(1) var<storage, read_write> Y: array<f32>;
@group(0) @binding(2) var<uniform> pr: P;
@compute @workgroup_size(128)
fn main(@builtin(workgroup_id) wid: vec3<u32>, @builtin(local_invocation_index) t: u32) {
  let qh = wid.x;
  let i = wid.y;
  let b = (i * 16u + qh) * pr.nchunks;
  var m = -3.0e38;
  for (var c = 0u; c < pr.nchunks; c++) { m = max(m, Part[(b + c) * 130u]); }
  var l = 0.0;
  var o = 0.0;
  for (var c = 0u; c < pr.nchunks; c++) {
    let po = (b + c) * 130u;
    if (Part[po + 1u] <= 0.0) { continue; }
    let f = exp(Part[po] - m);
    l += f * Part[po + 1u];
    o += f * Part[po + 2u + t];
  }
  Y[i * 2048u + qh * 128u + t] = o / l;
}`;

/**
 * Fast mode's decode attention (PERF O2): ATTN_DECODE's contract, grid and Part slots, with the
 * scores read coalesced. 16 consecutive lanes share a key: lane l loads 16 contiguous bytes (8
 * dims) of its 256-byte row, so a key row is one load of 16 lanes instead of 16 loads 256 bytes
 * apart, and the partial dots reduce with a 16-lane xor butterfly. The chunk's max and sum use
 * subgroupMax / subgroupAdd and one shared slot a subgroup (5 barriers instead of 17).
 * Needs subgroups of at least 16 lanes in invocation order. Summation order differs from
 * ATTN_DECODE (rounding only).
 */
export const ATTN_DECODE_SG = /* wgsl */ `
enable subgroups;
diagnostic(off, subgroup_uniformity);
struct P { chunk: u32, nchunks: u32, hstride: u32, scale: f32 }
@group(0) @binding(0) var<storage, read> Q: array<vec4<f32>>;
@group(0) @binding(1) var<storage, read> Kc: array<vec4<u32>>;
@group(0) @binding(2) var<storage, read> Vc: array<vec2<u32>>;
@group(0) @binding(3) var<storage, read> Info: array<u32>;
@group(0) @binding(4) var<storage, read_write> Part: array<f32>;
@group(0) @binding(5) var<uniform> pr: P;
var<workgroup> sc: array<f32, 256>;
var<workgroup> rs: array<f32, 16>;   // a subgroup's max (then sum): head a at [g], head b at [8 + g]
var<workgroup> osum: array<vec4<f32>, 256>;
@compute @workgroup_size(128)
fn main(@builtin(workgroup_id) wid: vec3<u32>, @builtin(local_invocation_index) t: u32,
        @builtin(subgroup_invocation_id) sid: u32, @builtin(subgroup_size) ssz: u32) {
  let c = wid.x;
  let h = wid.y;
  let i = wid.z;
  let base = Info[2u * i] + h * pr.hstride;
  let len = Info[2u * i + 1u] + 1u;
  let k0 = c * 128u;
  let k1 = min(len, k0 + 128u);
  let pidx = ((i * 16u + 2u * h) * pr.nchunks + c) * 130u;
  let pidx1 = ((i * 16u + 2u * h + 1u) * pr.nchunks + c) * 130u;
  if (k0 >= len) {
    if (t == 0u) { Part[pidx] = -3.0e38; Part[pidx + 1u] = 0.0; Part[pidx1] = -3.0e38; Part[pidx1 + 1u] = 0.0; }
    Part[pidx + 2u + t] = 0.0;
    Part[pidx1 + 2u + t] = 0.0;
    return;
  }
  let n = k1 - k0;
  // scores: lane sl of a key holds dims 8 sl .. 8 sl + 7 of both q heads
  let sl = t & 15u;
  let kp = t >> 4u;
  let qa0 = Q[i * 512u + 2u * h * 32u + 2u * sl] * pr.scale;
  let qa1 = Q[i * 512u + 2u * h * 32u + 2u * sl + 1u] * pr.scale;
  let qb0 = Q[i * 512u + (2u * h + 1u) * 32u + 2u * sl] * pr.scale;
  let qb1 = Q[i * 512u + (2u * h + 1u) * 32u + 2u * sl + 1u] * pr.scale;
  for (var ps = 0u; ps < (n + 7u) / 8u; ps++) {
    let jj = ps * 8u + kp;
    var sa = 0.0;
    var sb = 0.0;
    if (jj < n) {
      let w = Kc[(base + k0 + jj) * 16u + sl];
      let ka = vec4<f32>(unpack2x16float(w.x), unpack2x16float(w.y));
      let kb = vec4<f32>(unpack2x16float(w.z), unpack2x16float(w.w));
      sa = dot(qa0, ka) + dot(qa1, kb);
      sb = dot(qb0, ka) + dot(qb1, kb);
    }
    sa += subgroupShuffleXor(sa, 8u);
    sb += subgroupShuffleXor(sb, 8u);
    sa += subgroupShuffleXor(sa, 4u);
    sb += subgroupShuffleXor(sb, 4u);
    sa += subgroupShuffleXor(sa, 2u);
    sb += subgroupShuffleXor(sb, 2u);
    sa += subgroupShuffleXor(sa, 1u);
    sb += subgroupShuffleXor(sb, 1u);
    if (sl == 0u && jj < n) { sc[jj] = sa; sc[128u + jj] = sb; }
  }
  workgroupBarrier();
  // softmax over the chunk: thread t holds key t of both heads
  let g = t / ssz;
  let nsg = 128u / ssz;
  var s0 = -3.0e38;
  var s1 = -3.0e38;
  if (t < n) { s0 = sc[t]; s1 = sc[128u + t]; }
  let mx0 = subgroupMax(s0);
  let mx1 = subgroupMax(s1);
  if (sid == 0u) { rs[g] = mx0; rs[8u + g] = mx1; }
  workgroupBarrier();
  var m0 = rs[0];
  var m1 = rs[8];
  for (var k = 1u; k < nsg; k++) { m0 = max(m0, rs[k]); m1 = max(m1, rs[8u + k]); }
  var p0 = 0.0;
  var p1 = 0.0;
  if (t < n) { p0 = exp(s0 - m0); p1 = exp(s1 - m1); }
  sc[t] = p0;
  sc[128u + t] = p1;
  let su0 = subgroupAdd(p0);
  let su1 = subgroupAdd(p1);
  workgroupBarrier();
  if (sid == 0u) { rs[g] = su0; rs[8u + g] = su1; }
  workgroupBarrier();
  var l0 = 0.0;
  var l1 = 0.0;
  for (var k = 0u; k < nsg; k++) { l0 += rs[k]; l1 += rs[8u + k]; }
  // P V (as ATTN_DECODE): key group kg = t >> 5 takes keys kg, kg+4, ...; lane l holds dims 4l..4l+3
  let kg = t >> 5u;
  let l = t & 31u;
  var o0 = vec4<f32>(0.0);
  var o1 = vec4<f32>(0.0);
  for (var jj = kg; jj < n; jj += 4u) {
    let w = Vc[(base + k0 + jj) * 32u + l];
    let v = vec4<f32>(unpack2x16float(w.x), unpack2x16float(w.y));
    o0 += sc[jj] * v;
    o1 += sc[128u + jj] * v;
  }
  osum[t] = o0;
  osum[128u + t] = o1;
  workgroupBarrier();
  if (t < 64u) {
    let hh = t >> 5u;
    let ob = hh * 128u + l;
    let o = osum[ob] + osum[ob + 32u] + osum[ob + 64u] + osum[ob + 96u];
    let po = select(pidx, pidx1, hh == 1u);
    Part[po + 2u + 4u * l] = o.x;
    Part[po + 3u + 4u * l] = o.y;
    Part[po + 4u + 4u * l] = o.z;
    Part[po + 5u + 4u * l] = o.w;
  }
  if (t == 0u) { Part[pidx] = m0; Part[pidx + 1u] = l0; Part[pidx1] = m1; Part[pidx1 + 1u] = l1; }
}`;

/**
 * The causal split of the flash kernels: key tiles [0, kfull) lie wholly below the diagonal of
 * every query row of the workgroup, inside the keys, and the workgroup's rows are all real, so
 * they skip the per-key mask (it would change no score there); the rest keep it. Every score,
 * maximum and sum is the same arithmetic in the same order as one masked loop.
 */
const flashSplit = (bq: string, bk: string) => `  var kfull = 0u;
  if (p0 + ${bq} <= pr.S) {
    var lastfull = total;
    if (pr.causal0 != 0xffffffffu) { lastfull = min(total, pr.causal0 + p0 + 1u); }
    kfull = lastfull / ${bk} * ${bk};
  }`;

/** One key tile of ATTN_FLASH; `masked`: the per-key causal / bounds checks (see flashSplit). */
const flashF32Tile = (
	masked: boolean
) => `${U(8, (i) => `    ks[(lj + ${4 * i}u) * 32u + (lq ^ (((lj + ${4 * i}u) >> 2u) & 7u))] = f16x4(kr${i});`)}
    workgroupBarrier();
    // this tile's V in flight during the scores
${U(8, (i) => `    let vr${i} = kwords(kb + lj + ${4 * i}u, h, lq, true);`)}
    var s = vec4<f32>(0.0);
    for (var d = 0u; d < 32u; d++) {
      let q = qs[sr * 32u + (d ^ (sr & 7u))];
      s.x += dot(q, ks[(sk + 0u) * 32u + (d ^ kq)]);
      s.y += dot(q, ks[(sk + 1u) * 32u + (d ^ kq)]);
      s.z += dot(q, ks[(sk + 2u) * 32u + (d ^ kq)]);
      s.w += dot(q, ks[(sk + 3u) * 32u + (d ^ kq)]);
    }
${masked ? U(4, (c) => `    { let j = kb + sk + ${c}u; var v = s.${XYZW[c]}; if (j >= total || j > lim || sp >= pr.S) { v = -3.0e38; } ps[sr * 33u + sk + ${c}u] = v; }`) : U(4, (c) => `    ps[sr * 33u + sk + ${c}u] = s.${XYZW[c]};`)}
    workgroupBarrier();
    if (t < 16u) {
      var mx = rowm[t];
      for (var c = 0u; c < 32u; c++) { mx = max(mx, ps[t * 33u + c]); }
      var l = 0.0;
      for (var c = 0u; c < 32u; c++) {
        let e = select(exp(ps[t * 33u + c] - mx), 0.0, ps[t * 33u + c] <= -1.0e38);
        ps[t * 33u + c] = e;
        l += e;
      }
      let a = select(exp(rowm[t] - mx), 0.0, rowm[t] <= -1.0e38);
      rowa[t] = a;
      rowl[t] = rowl[t] * a + l;
      rowm[t] = mx;
    }
    // V tile -> ks
${U(8, (i) => `    ks[(lj + ${4 * i}u) * 32u + (lq ^ (((lj + ${4 * i}u) >> 2u) & 7u))] = f16x4(vr${i});`)}
    workgroupBarrier();
    // the next tile's K in flight during P V
    if (kb + BK < kend) {
${U(8, (i) => `      kr${i} = kwords(kb + BK + lj + ${4 * i}u, h, lq, false);`)}
    }
    let a = rowa[orow];
${U(4, (c) => `    o${c} *= a;`)}
    for (var j = 0u; j < BK; j++) {
      let pj = ps[orow * 33u + j];
      let sz = (j >> 2u) & 7u;
${U(4, (c) => `      o${c} += pj * ks[j * 32u + ${8 * c}u + (oc ^ sz)];`)}
    }
    workgroupBarrier();
`;

/**
 * Flash attention for many queries (AR prefill, causal; NAR block, unmasked). Keys 0..nA-1 come
 * from the cache (Kc/Vc at row base aBase per head with stride aStride), keys nA..nA+nB-1 from a
 * second head-major source (Kb/Vb, stride bStride). Query position p (0..S-1) sees key j when
 * j <= causal0 + p (causal) or always (causal0 = 0xffffffff).
 * Workgroup: 8 query positions x 2 q heads of one kv head; key tiles of 32.
 * Shared tiles are XOR-swizzled (vec4 q of row r at r * 32 + (q ^ swizzle(r))) so the score and
 * P V reads of a subgroup hit distinct banks; the next tile's K and this tile's V are fetched
 * into registers one phase ahead. Every output keeps the same arithmetic in the same order.
 */
export const ATTN_FLASH = /* wgsl */ `
struct P { S: u32, nA: u32, nB: u32, aBase: u32, aStride: u32, bStride: u32, causal0: u32, qoff: u32, yoff: u32, scale: f32, p0: u32, p1: u32 }
@group(0) @binding(0) var<storage, read> Q: array<f32>;
@group(0) @binding(1) var<storage, read> Kc: array<u32>;
@group(0) @binding(2) var<storage, read> Vc: array<u32>;
@group(0) @binding(3) var<storage, read> Kb: array<u32>;
@group(0) @binding(4) var<storage, read> Vb: array<u32>;
@group(0) @binding(5) var<storage, read_write> Y: array<f32>;
@group(0) @binding(6) var<uniform> pr: P;
const BQ = 8u;
const NR = 16u;
const BK = 32u;
var<workgroup> qs: array<vec4<f32>, 512>;   // [16 rows][32 vec4], vec4 q of row r at r * 32 + (q ^ (r & 7))
var<workgroup> ks: array<vec4<f32>, 1024>;  // [32 keys][32 vec4], vec4 q of key j at j * 32 + (q ^ ((j >> 2) & 7))
var<workgroup> ps: array<f32, 528>;         // [16 rows][32 keys] (padded to 33)
var<workgroup> rowm: array<f32, 16>;
var<workgroup> rowl: array<f32, 16>;
var<workgroup> rowa: array<f32, 16>;
fn kword(j: u32, h: u32, w: u32, isv: bool) -> u32 {
  if (j < pr.nA) {
    let o = (pr.aBase + h * pr.aStride + j) * 64u + w;
    if (isv) { return Vc[o]; }
    return Kc[o];
  }
  let o = (h * pr.bStride + j - pr.nA) * 64u + w;
  if (isv) { return Vb[o]; }
  return Kb[o];
}
// the two f16x2 words of vec4 q of key j, or zero past the last key
fn kwords(j: u32, h: u32, q: u32, isv: bool) -> vec2<u32> {
  var v = vec2<u32>(0u);
  if (j < pr.nA + pr.nB) { v = vec2<u32>(kword(j, h, 2u * q, isv), kword(j, h, 2u * q + 1u, isv)); }
  return v;
}
fn f16x4(w: vec2<u32>) -> vec4<f32> {
  return vec4<f32>(unpack2x16float(w.x), unpack2x16float(w.y));
}
@compute @workgroup_size(128)
fn main(@builtin(workgroup_id) wid: vec3<u32>, @builtin(local_invocation_index) t: u32) {
  let h = wid.y;
  let p0 = wid.x * BQ;
  // rows r = 0..15: position p0 + (r & 7), q head 2h + (r >> 3)
  for (var e = t; e < 512u; e += 128u) {
    let r = e >> 5u;
    let p = p0 + (r & 7u);
    var v = vec4<f32>(0.0);
    if (p < pr.S) {
      let qo = (pr.qoff + p) * 512u + (2u * h + (r >> 3u)) * 32u + (e & 31u);
      v = vec4<f32>(Q[4u * qo], Q[4u * qo + 1u], Q[4u * qo + 2u], Q[4u * qo + 3u]);
    }
    qs[e ^ (r & 7u)] = v * pr.scale;
  }
  if (t < 16u) { rowm[t] = -3.0e38; rowl[t] = 0.0; }
  let total = pr.nA + pr.nB;
  var kend = total;
  if (pr.causal0 != 0xffffffffu) { kend = min(total, pr.causal0 + min(p0 + BQ, pr.S)); }
  let sr = t >> 3u;          // score row
  let kq = t & 7u;
  let sk = kq * 4u;          // score keys sk..sk+3
  let orow = t >> 3u;        // output row
  let oc = t & 7u;           // output vec4 columns oc + 8c (dims 4 * oc + 32c ..)
${U(4, (c) => `  var o${c} = vec4<f32>(0.0);`)}
  let sp = p0 + (sr & 7u);
  var lim = 0xffffffffu;
  if (pr.causal0 != 0xffffffffu) { lim = pr.causal0 + sp; }
  // tile loads: thread t moves vec4 lq of keys lj + 4u * i
  let lj = t >> 5u;
  let lq = t & 31u;
${U(8, (i) => `  var kr${i} = kwords(lj + ${4 * i}u, h, lq, false);`)}
  workgroupBarrier();
${flashSplit('BQ', 'BK')}
  var kb = 0u;
  for (; kb < kfull; kb += BK) {
${flashF32Tile(false)}  }
  for (; kb < kend; kb += BK) {
${flashF32Tile(true)}  }
  let p = p0 + (orow & 7u);
  if (p < pr.S) {
    let l = rowl[orow];
    let inv = select(1.0 / l, 0.0, l == 0.0);
    let yo = (pr.yoff + p) * 2048u + (2u * h + (orow >> 3u)) * 128u + oc * 4u;
${U(4, (c) => `    { let v = o${c} * inv; Y[yo + ${32 * c}u] = v.x; Y[yo + ${32 * c + 1}u] = v.y; Y[yo + ${32 * c + 2}u] = v.z; Y[yo + ${32 * c + 3}u] = v.w; }`)}
  }
}`;

/** One key tile of ATTN_FLASH_F16_64; `masked`: the per-key causal / bounds checks (see flashSplit). */
const flashF16x64Tile = (
	masked: boolean
) => `${U(4, (i) => `    Ks[(lj + ${8 * i}u) * 32u + (lq ^ (((lj + ${8 * i}u) >> 2u) & 7u))] = kr${i};`)}
    workgroupBarrier();
    // this tile's V in flight during the scores
${U(4, (i) => `    let vr${i} = kv(kb + lj + ${8 * i}u, h, lq, true);`)}
${U(2, (i) => U(4, (j) => `    var s${i}${j} = 0.0;`))}
    for (var d = 0u; d < 32u; d++) {
      let qa = vec4<f32>(Qs[ra * 32u + (d ^ (ra & 15u))]);
      let qb = vec4<f32>(Qs[rb * 32u + (d ^ (rb & 15u))]);
${U(4, (j) => `      { let k = vec4<f32>(Ks[(4u * kq + ${j}u) * 32u + (d ^ kq)]); s0${j} += dot(qa, k); s1${j} += dot(qb, k); }`)}
    }
    var ma = -3.0e38;
    var mb = -3.0e38;
${
	masked
		? U(
				4,
				(j) => `    { let key = kb + 4u * kq + ${j}u;
      if (key >= total || key > lima || pa >= pr.S) { s0${j} = -3.0e38; }
      if (key >= total || key > limb || pb >= pr.S) { s1${j} = -3.0e38; }
      ma = max(ma, s0${j}); mb = max(mb, s1${j}); }`
			)
		: U(4, (j) => `    ma = max(ma, s0${j}); mb = max(mb, s1${j});`)
}
    part[ra * 8u + kq] = ma;
    part[rb * 8u + kq] = mb;
    workgroupBarrier();
    var na = rowm[ra];
    var nb = rowm[rb];
    for (var c = 0u; c < 8u; c++) { na = max(na, part[ra * 8u + c]); nb = max(nb, part[rb * 8u + c]); }
    workgroupBarrier();
    var la = 0.0;
    var lb = 0.0;
${U(
	4,
	(j) => `    { let ea = select(exp(s0${j} - na), 0.0, s0${j} <= -1.0e38);
      let eb = select(exp(s1${j} - nb), 0.0, s1${j} <= -1.0e38);
      let pp = vec2<f16>(f16(ea), f16(eb));
      Ps[(4u * kq + ${j}u) * 32u + (rp ^ (4u * kq))] = pp; la += f32(pp.x); lb += f32(pp.y); }`
)}
    part[ra * 8u + kq] = la;
    part[rb * 8u + kq] = lb;
    if (kq == 0u) { mnew[ra] = na; mnew[rb] = nb; }
    workgroupBarrier();
${U(4, (i) => `    Ks[(lj + ${8 * i}u) * 32u + (lq ^ (((lj + ${8 * i}u) >> 2u) & 7u))] = vr${i};`)}
    if (t < 64u) {
      var sum = 0.0;
      for (var c = 0u; c < 8u; c++) { sum += part[t * 8u + c]; }
      let a = select(exp(rowm[t] - mnew[t]), 0.0, rowm[t] <= -1.0e38);
      rowa[t] = a;
      rowl[t] = rowl[t] * a + sum;
      rowm[t] = mnew[t];
    }
    workgroupBarrier();
    // the next tile's K in flight during P V
    if (kb + 32u < kend) {
${U(4, (i) => `      kr${i} = kv(kb + 32u + lj + ${8 * i}u, h, lq, false);`)}
    }
${U(4, (i) => `    { let a = rowa[4u * rg + ${i}u]; o${i}a *= a; o${i}b *= a; }`)}
    for (var j = 0u; j < 32u; j++) {
      let sz = (j >> 2u) & 7u;
      let va = vec4<f32>(Ks[j * 32u + (dg ^ sz)]);
      let vb = vec4<f32>(Ks[j * 32u + 16u + (dg ^ sz)]);
      let p01 = vec2<f32>(Ps[j * 32u + ((2u * rg) ^ (4u * sz))]);
      let p23 = vec2<f32>(Ps[j * 32u + ((2u * rg + 1u) ^ (4u * sz))]);
      o0a += p01.x * va; o0b += p01.x * vb;
      o1a += p01.y * va; o1b += p01.y * vb;
      o2a += p23.x * va; o2b += p23.x * vb;
      o3a += p23.y * va; o3b += p23.y * vb;
    }
    workgroupBarrier();
`;

/**
 * Flash attention, f16 tiles, 64 query rows (32 positions x the 2 q heads of kv head h) per
 * workgroup of 256 threads, key tiles of 32: every K/V tile serves twice the queries of
 * ATTN_FLASH_F16. P is kept in f16 as [key][row pair] so P V reads two rows per load; the
 * softmax normaliser sums those same rounded weights, so numerator and denominator agree even
 * where a GPU flushes f16 subnormals to zero.
 * Shared memory: Q 16 KiB + K/V 8 KiB + P 4 KiB + stats 3 KiB = 31,744 bytes.
 * Scores: each thread 2 rows x 4 keys; P V: each thread 4 rows x the vec4 columns dg, dg + 16.
 * Row r -> position p0 + (r & 31), q head 2h + (r >> 5).
 * Q and K/V tiles are XOR-swizzled (vec4 q of Q row r at r * 32 + (q ^ (r & 15)), of key j at
 * j * 32 + (q ^ ((j >> 2) & 7))) so a subgroup's score and P V reads hit distinct banks, and the
 * next tile's K and this tile's V are fetched into registers one phase ahead. Every output keeps
 * the same arithmetic in the same order.
 */
export const ATTN_FLASH_F16_64 = /* wgsl */ `
enable f16;
struct P { S: u32, nA: u32, nB: u32, aBase: u32, aStride: u32, bStride: u32, causal0: u32, qoff: u32, yoff: u32, scale: f32, p0: u32, p1: u32 }
@group(0) @binding(0) var<storage, read> Q: array<vec4<f32>>;
@group(0) @binding(1) var<storage, read> Kc: array<vec2<u32>>;
@group(0) @binding(2) var<storage, read> Vc: array<vec2<u32>>;
@group(0) @binding(3) var<storage, read> Kb: array<vec2<u32>>;
@group(0) @binding(4) var<storage, read> Vb: array<vec2<u32>>;
@group(0) @binding(5) var<storage, read_write> Y: array<vec4<f32>>;
@group(0) @binding(6) var<uniform> pr: P;
var<workgroup> Qs: array<vec4<f16>, 2048>;   // [64 rows][32], swizzled
var<workgroup> Ks: array<vec4<f16>, 1024>;   // [32 keys][32], K then V, swizzled
var<workgroup> Ps: array<vec2<f16>, 1024>;   // [32 keys][32 row pairs], pair q of key j at j * 32 + (q ^ (4 * ((j >> 2) & 7)))
var<workgroup> part: array<f32, 512>;        // [64 rows][8] partial max / sum
var<workgroup> rowm: array<f32, 64>;
var<workgroup> rowl: array<f32, 64>;
var<workgroup> rowa: array<f32, 64>;
var<workgroup> mnew: array<f32, 64>;
fn kv(j: u32, h: u32, q: u32, isv: bool) -> vec4<f16> {
  var w = vec2<u32>(0u);
  if (j >= pr.nA + pr.nB) { return vec4<f16>(0.0); }
  if (j < pr.nA) {
    let o = (pr.aBase + h * pr.aStride + j) * 32u + q;
    if (isv) { w = Vc[o]; } else { w = Kc[o]; }
  } else {
    let o = (h * pr.bStride + j - pr.nA) * 32u + q;
    if (isv) { w = Vb[o]; } else { w = Kb[o]; }
  }
  return bitcast<vec4<f16>>(w);
}
@compute @workgroup_size(256)
fn main(@builtin(workgroup_id) wid: vec3<u32>, @builtin(local_invocation_index) t: u32) {
  let h = wid.y;
  let p0 = wid.x * 32u;
  for (var e = t; e < 2048u; e += 256u) {
    let r = e >> 5u;
    let p = p0 + (r & 31u);
    var v = vec4<f32>(0.0);
    if (p < pr.S) { v = Q[(pr.qoff + p) * 512u + (2u * h + (r >> 5u)) * 32u + (e & 31u)] * pr.scale; }
    Qs[e ^ (r & 15u)] = vec4<f16>(v);
  }
  if (t < 64u) { rowm[t] = -3.0e38; rowl[t] = 0.0; }
  let total = pr.nA + pr.nB;
  var kend = total;
  if (pr.causal0 != 0xffffffffu) { kend = min(total, pr.causal0 + min(p0 + 32u, pr.S)); }
  let rp = t >> 3u;
  let kq = t & 7u;
  let ra = 2u * rp;
  let rb = ra + 1u;
  let pa = p0 + (ra & 31u);
  let pb = p0 + (rb & 31u);
  var lima = 0xffffffffu;
  var limb = 0xffffffffu;
  if (pr.causal0 != 0xffffffffu) { lima = pr.causal0 + pa; limb = pr.causal0 + pb; }
  let rg = t >> 4u;
  let dg = t & 15u;
${U(4, (i) => `  var o${i}a = vec4<f32>(0.0);\n  var o${i}b = vec4<f32>(0.0);`)}
  // tile loads: thread t moves vec4 lq of keys lj + 8u * i
  let lj = t >> 5u;
  let lq = t & 31u;
${U(4, (i) => `  var kr${i} = kv(lj + ${8 * i}u, h, lq, false);`)}
  workgroupBarrier();
${flashSplit('32u', '32u')}
  var kb = 0u;
  for (; kb < kfull; kb += 32u) {
${flashF16x64Tile(false)}  }
  for (; kb < kend; kb += 32u) {
${flashF16x64Tile(true)}  }
${U(
	4,
	(i) => `  { let r = 4u * rg + ${i}u;
    let p = p0 + (r & 31u);
    if (p < pr.S) {
      let l = rowl[r];
      let inv = select(1.0 / l, 0.0, l == 0.0);
      let yo = (pr.yoff + p) * 512u + (2u * h + (r >> 5u)) * 32u + dg;
      Y[yo] = o${i}a * inv;
      Y[yo + 16u] = o${i}b * inv;
    } }`
)}
}`;

/** One 64-key tile of ATTN_FLASH_SG64; `masked`: the per-key causal / bounds checks (see flashSplit). */
const flashSg64Tile = (
	masked: boolean,
	count: boolean
) => `${U(8, (i) => `    KV[(lj + ${8 * i}u) * 32u + (lq ^ ((lj + ${8 * i}u) & 15u))] = kr${i};`)}
    workgroupBarrier();
    // this tile's V in flight during the scores
${U(8, (i) => `    let vr${i} = kv(kb + lj + ${8 * i}u, h, lq, true);`)}
${U(4, (i) => U(4, (k) => `    var s${i}${k} = 0.0;`))}
    for (var d = 0u; d < 32u; d++) {
${U(4, (i) => `      let q${i} = vec4<f32>(Qs[(4u * rg + ${i}u) * 32u + (d ^ ((4u * rg + ${i}u) & 15u))]);`)}
      let kd = d ^ c;
${U(4, (k) => `      { let kk = vec4<f32>(KV[(c + ${16 * k}u) * 32u + kd]);${U(4, (i) => ` s${i}${k} += dot(q${i}, kk);`, '')} }`)}
    }
${
	masked
		? U(
				4,
				(k) => `    { let key = kb + c + ${16 * k}u;
${U(4, (i) => `      if (key >= total || key > lim${i} || pp + ${i}u >= pr.S) { s${i}${k} = -3.0e38; }`)} }`
			)
		: ''
}
    // row maxima over the 16 lanes of the row group, in registers
${U(
	4,
	(i) => `    var mx${i} = max(max(s${i}0, s${i}1), max(s${i}2, s${i}3));
    mx${i} = max(mx${i}, subgroupShuffleXor(mx${i}, 8u));
    mx${i} = max(mx${i}, subgroupShuffleXor(mx${i}, 4u));
    mx${i} = max(mx${i}, subgroupShuffleXor(mx${i}, 2u));
    mx${i} = max(mx${i}, subgroupShuffleXor(mx${i}, 1u));
    let mn${i} = max(m${i}, mx${i});
    let a${i} = select(exp(m${i} - mn${i}), 0.0, m${i} <= -1.0e38);`
)}
    // P rounded to f16 (packed two rows a word for the hand-off); the row sums add the same
    // rounded weights the P V products use
${U(4, (i) => `    var ls${i} = 0.0;`)}
${U(
	4,
	(
		k
	) => `    let w01${k} = pack2x16float(vec2<f32>(select(exp(s0${k} - mn0), 0.0, s0${k} <= -1.0e38), select(exp(s1${k} - mn1), 0.0, s1${k} <= -1.0e38)));
    let w23${k} = pack2x16float(vec2<f32>(select(exp(s2${k} - mn2), 0.0, s2${k} <= -1.0e38), select(exp(s3${k} - mn3), 0.0, s3${k} <= -1.0e38)));
    { let f01 = unpack2x16float(w01${k}); let f23 = unpack2x16float(w23${k}); ls0 += f01.x; ls1 += f01.y; ls2 += f23.x; ls3 += f23.y; }`
)}
${U(
	4,
	(i) => `    ls${i} += subgroupShuffleXor(ls${i}, 8u);
    ls${i} += subgroupShuffleXor(ls${i}, 4u);
    ls${i} += subgroupShuffleXor(ls${i}, 2u);
    ls${i} += subgroupShuffleXor(ls${i}, 1u);
    l${i} = l${i} * a${i} + ls${i};
    m${i} = mn${i};
    o${i}a *= a${i};
    o${i}b *= a${i};`
)}
    workgroupBarrier();
    // V tile over the K tile
${U(8, (i) => `    KV[(lj + ${8 * i}u) * 32u + (lq ^ ((lj + ${8 * i}u) & 15u))] = vr${i};`)}
    workgroupBarrier();
    // the next tile's K in flight during P V
    if (kb + 64u < kend) {
${U(8, (i) => `      kr${i} = kv(kb + 64u + lj + ${8 * i}u, h, lq, false);`)}
    }
    // P V: key 16k + cc's weights come from lane cc of the row group
${U(
	4,
	(k) => `    for (var cc = 0u; cc < 16u; cc++) {
      let u01 = subgroupShuffle(w01${k}, src0 + cc);
      let u23 = subgroupShuffle(w23${k}, src0 + cc);
      let p01 = unpack2x16float(u01);
      let p23 = unpack2x16float(u23);${
				count
					? `
      { let z = (u01 | u23) == 0u; zrg += select(0u, 1u, z); zsg += select(0u, 1u, subgroupAll(z)); }`
					: ''
			}
      let j = ${16 * k}u + cc;
      let va = vec4<f32>(KV[j * 32u + (c ^ cc)]);
      let vb = vec4<f32>(KV[j * 32u + 16u + (c ^ cc)]);
      o0a += p01.x * va; o0b += p01.x * vb;
      o1a += p01.y * va; o1b += p01.y * vb;
      o2a += p23.x * va; o2b += p23.x * vb;
      o3a += p23.y * va; o3b += p23.y * vb;
    }`
)}
${count ? '    seen += 64u;\n' : ''}    workgroupBarrier();
`;

/**
 * Fast mode's flash attention (PERF O1): ATTN_FLASH's contract and uniform, 64 query rows (32
 * positions x the 2 q heads of kv head h) per workgroup of 256 threads, key tiles of 64.
 * Thread t = 16 rg + c owns rows 4 rg .. 4 rg + 3 in both phases: keys c + 16k (k < 4) of the
 * scores, then the vec4 columns c and c + 16 of P V. Row maxima, sums and rescales stay in
 * registers (16-lane xor butterflies); each thread's P goes to the P V threads of its row group
 * by subgroupShuffle, packed as f16 pairs in u32. Shared memory is only Q and one K/V tile, f16,
 * XOR-swizzled (vec4 q of row / key r at r * 32 + (q ^ (r & 15))): 32,768 bytes, no bank
 * conflicts; 4 barriers per 64 keys. Needs shader-f16, subgroups of at least 16 lanes in
 * invocation order, and 32 KiB of workgroup memory. Numerics as ATTN_FLASH_F16_64 (f16 Q, K, V
 * and P, f32 scores and sums) but the running max moves per 64 keys: rounding only.
 */
export const ATTN_FLASH_SG64 = flashSg64Source(false);
/**
 * Debug: ATTN_FLASH_SG64 that also counts its P V key steps whose weights are all zero. Binding
 * 6: atomic counters [key steps of subgroups, those all-zero across the subgroup, all-zero
 * steps of 16-lane row groups, key steps of row groups]; the uniform moves to binding 7.
 */
export const ATTN_FLASH_SG64_COUNT = flashSg64Source(true);
function flashSg64Source(count: boolean): string {
	return /* wgsl */ `
enable f16;
enable subgroups;
diagnostic(off, subgroup_uniformity);
struct P { S: u32, nA: u32, nB: u32, aBase: u32, aStride: u32, bStride: u32, causal0: u32, qoff: u32, yoff: u32, scale: f32, p0: u32, p1: u32 }
@group(0) @binding(0) var<storage, read> Q: array<vec4<f32>>;
@group(0) @binding(1) var<storage, read> Kc: array<vec2<u32>>;
@group(0) @binding(2) var<storage, read> Vc: array<vec2<u32>>;
@group(0) @binding(3) var<storage, read> Kb: array<vec2<u32>>;
@group(0) @binding(4) var<storage, read> Vb: array<vec2<u32>>;
@group(0) @binding(5) var<storage, read_write> Y: array<vec4<f32>>;
${count ? '@group(0) @binding(6) var<storage, read_write> Cnt: array<atomic<u32>>;\n@group(0) @binding(7) var<uniform> pr: P;' : '@group(0) @binding(6) var<uniform> pr: P;'}
var<workgroup> Qs: array<vec4<f16>, 2048>;   // [64 rows][32], swizzled
var<workgroup> KV: array<vec4<f16>, 2048>;   // [64 keys][32], K then V, swizzled
fn kv(j: u32, h: u32, q: u32, isv: bool) -> vec4<f16> {
  var w = vec2<u32>(0u);
  if (j >= pr.nA + pr.nB) { return vec4<f16>(0.0); }
  if (j < pr.nA) {
    let o = (pr.aBase + h * pr.aStride + j) * 32u + q;
    if (isv) { w = Vc[o]; } else { w = Kc[o]; }
  } else {
    let o = (h * pr.bStride + j - pr.nA) * 32u + q;
    if (isv) { w = Vb[o]; } else { w = Kb[o]; }
  }
  return bitcast<vec4<f16>>(w);
}
@compute @workgroup_size(256)
fn main(@builtin(workgroup_id) wid: vec3<u32>, @builtin(local_invocation_index) t: u32,
        @builtin(subgroup_invocation_id) sid: u32) {
  let h = wid.y;
  let p0 = wid.x * 32u;
  for (var e = t; e < 2048u; e += 256u) {
    let r = e >> 5u;
    let p = p0 + (r & 31u);
    var v = vec4<f32>(0.0);
    if (p < pr.S) { v = Q[(pr.qoff + p) * 512u + (2u * h + (r >> 5u)) * 32u + (e & 31u)] * pr.scale; }
    Qs[r * 32u + ((e & 31u) ^ (r & 15u))] = vec4<f16>(v);
  }
  let total = pr.nA + pr.nB;
  var kend = total;
  if (pr.causal0 != 0xffffffffu) { kend = min(total, pr.causal0 + min(p0 + 32u, pr.S)); }
  let rg = t >> 4u;
  let c = t & 15u;
  let src0 = sid & ~15u;
  // rows 4 rg + i: position pp + i, q head 2h + (rg >> 3)
  let pp = p0 + ((4u * rg) & 31u);
${U(4, (i) => `  var lim${i} = 0xffffffffu;`)}
  if (pr.causal0 != 0xffffffffu) {
${U(4, (i) => `    lim${i} = pr.causal0 + pp + ${i}u;`)}
  }
${U(
	4,
	(i) => `  var m${i} = -3.0e38;
  var l${i} = 0.0;
  var o${i}a = vec4<f32>(0.0);
  var o${i}b = vec4<f32>(0.0);`
)}
  // tile loads: thread t moves vec4 lq of keys lj + 8i
  let lj = t >> 5u;
  let lq = t & 31u;
${U(8, (i) => `  var kr${i} = kv(lj + ${8 * i}u, h, lq, false);`)}
${count ? '  var zrg = 0u;\n  var zsg = 0u;\n  var seen = 0u;' : ''}
  workgroupBarrier();
${flashSplit('32u', '64u')}
  var kb = 0u;
  for (; kb < kfull; kb += 64u) {
${flashSg64Tile(false, count)}  }
  for (; kb < kend; kb += 64u) {
${flashSg64Tile(true, count)}  }
${count ? '  if (sid == 0u) { atomicAdd(&Cnt[0], seen); atomicAdd(&Cnt[1], zsg); }\n  if (c == 0u) { atomicAdd(&Cnt[2], zrg); atomicAdd(&Cnt[3], seen); }' : ''}
  let yh = (2u * h + (rg >> 3u)) * 32u + c;
${U(
	4,
	(i) => `  if (pp + ${i}u < pr.S) {
    let inv = select(1.0 / l${i}, 0.0, l${i} == 0.0);
    let yo = (pr.yoff + pp + ${i}u) * 512u + yh;
    Y[yo] = o${i}a * inv;
    Y[yo + 16u] = o${i}b * inv;
  }`
)}
}`;
}

/** One 64-key tile of ATTN_FLASH_SG2; `masked`: the per-key causal / bounds checks (see flashSplit). */
const flashSg2Tile = (
	masked: boolean,
	probe: boolean
) => `${U(8, (i) => `    KV[(lj + ${8 * i}u) * 32u + (lq ^ ((lj + ${8 * i}u) & 15u))] = kr${i};`)}
    workgroupBarrier();
    // this tile's V in flight during the scores
${U(8, (i) => `    let vr${i} = kv(kb + lj + ${8 * i}u, h, lq, true);`)}
    // s{k}: the scores of key c + 16k with the thread's four rows, f32 sums by FMA, dims in order
${U(4, (k) => `    var s${k} = vec4<f32>(0.0);`)}
    for (var d = 0u; d < 32u; d++) {
${U(4, (i) => `      let q${i} = vec4<f32>(Q[qrow + ${512 * i}u + d]);`)}
${U(4, (x) => `      let q${XYZW[x]} = vec4<f32>(q0.${XYZW[x]}, q1.${XYZW[x]}, q2.${XYZW[x]}, q3.${XYZW[x]});`)}
      let kd = d ^ c;
${U(4, (k) => `      { let kk = vec4<f32>(KV[(c + ${16 * k}u) * 32u + kd]); s${k} = fma(qw, vec4<f32>(kk.w), fma(qz, vec4<f32>(kk.z), fma(qy, vec4<f32>(kk.y), fma(qx, vec4<f32>(kk.x), s${k})))); }`)}
    }
${
	masked
		? U(
				4,
				(k) => `    { let key = kb + c + ${16 * k}u;
${U(4, (i) => `      if (key >= total || key > lim${i} || pp + ${i}u >= pr.S) { s${k}.${XYZW[i]} = -3.0e38; }`)} }`
			)
		: ''
}
    // row maxima and sums over the 16 lanes of the row group, in registers
    var mx = max(max(s0, s1), max(s2, s3));
    mx = max(mx, subgroupShuffleXor(mx, 8u));
    mx = max(mx, subgroupShuffleXor(mx, 4u));
    mx = max(mx, subgroupShuffleXor(mx, 2u));
    mx = max(mx, subgroupShuffleXor(mx, 1u));
    let mn = max(m, mx);
    let a = select(exp(m - mn), vec4<f32>(0.0), m <= vec4<f32>(-1.0e38));
    // P rounded to f16; the row sums add the same rounded weights the P V products use
${U(4, (k) => `    let pw${k} = vec4<f16>(select(exp(s${k} - mn), vec4<f32>(0.0), s${k} <= vec4<f32>(-1.0e38)));`)}
    var ls = vec4<f32>(pw0) + vec4<f32>(pw1) + vec4<f32>(pw2) + vec4<f32>(pw3);
    ls += subgroupShuffleXor(ls, 8u);
    ls += subgroupShuffleXor(ls, 4u);
    ls += subgroupShuffleXor(ls, 2u);
    ls += subgroupShuffleXor(ls, 1u);
    l = l * a + ls;
    m = mn;
${U(4, (i) => `    o${i}a *= a.${XYZW[i]}; o${i}b *= a.${XYZW[i]};`)}
${U(4, (k) => `    Ps[rg * 64u + c + ${16 * k}u] = pw${k};`)}
    workgroupBarrier();
    // V tile over the K tile
${U(8, (i) => `    KV[(lj + ${8 * i}u) * 32u + (lq ^ ((lj + ${8 * i}u) & 15u))] = vr${i};`)}
    workgroupBarrier();
    // the next tile's K in flight during P V
    if (kb + 64u < kend) {
${U(8, (i) => `      kr${i} = kv(kb + 64u + lj + ${8 * i}u, h, lq, false);`)}
    }
    // P V of the tile's 64 keys, in f16
${U(4, (i) => `    var po${i}a = vec4<f16>(0.0); var po${i}b = vec4<f16>(0.0);`)}
    for (var j = 0u; j < 64u; j++) {
      let pw = Ps[rg * 64u + j];
      let va = KV[j * 32u + (c ^ (j & 15u))];
      let vb = KV[j * 32u + 16u + (c ^ (j & 15u))];
${U(4, (i) => `      po${i}a = fma(vec4<f16>(pw.${XYZW[i]}), va, po${i}a); po${i}b = fma(vec4<f16>(pw.${XYZW[i]}), vb, po${i}b);`)}
    }
${probe ? U(4, (i) => `    pmax = max(pmax, max(abs(po${i}a), abs(po${i}b)));`) : ''}
${U(4, (i) => `    o${i}a += vec4<f32>(po${i}a); o${i}b += vec4<f32>(po${i}b);`)}
    workgroupBarrier();
`;

/** Workgroup memory of ATTN_FLASH_SG2: one K/V tile and the tile's P. */
export const FLASH_SG2_BYTES = 24576;

/**
 * Fast mode's flash attention of the sound tower: ATTN_FLASH_SG64's contract, grid, K/V tile and
 * thread ownership (t = 16 rg + c owns rows 4 rg .. 4 rg + 3: keys c + 16k of the scores, the
 * vec4 columns c and c + 16 of P V), with three changes.
 *   Q is read from a buffer of f16 already scaled (Q_HALF writes it; binding 0, pr.scale unused),
 *   not staged in shared memory: the scores are f32 sums of f16 products by FMA chains.
 *   Each thread's P goes to the P V threads of its row group through shared memory ([16 row
 *   groups][64 keys] of the four rows in f16) and not by subgroupShuffle: one load a key.
 *   The P V products of a key tile sum into f16 registers that go to the f32 output after the
 *   tile (f16 multiply-adds are the faster ones on Apple's GPUs). A sum of 64 keys stays below
 *   64 times the largest |V|, and the weights bound |V| by 192 in the 3B and the 4.6B: a fifth
 *   of the f16 range (validate.ts halfRange computes the bound and reads the largest sums).
 * Shared memory: 24,576 bytes; 4 barriers per 64 keys. Needs what ATTN_FLASH_SG64 needs.
 * Rounding against ATTN_FLASH_SG64: the P V sums (about 1e-3 relative on random inputs).
 * `probe` (debug): binding 6 holds atomic maxima as f32 bits: [pr.p0] the largest |f16 P V sum|;
 * the uniform moves to binding 7.
 */
export const ATTN_FLASH_SG2 = flashSg2Source(false);
export const ATTN_FLASH_SG2_PROBE = flashSg2Source(true);
function flashSg2Source(probe: boolean): string {
	return /* wgsl */ `
enable f16;
enable subgroups;
diagnostic(off, subgroup_uniformity);
struct P { S: u32, nA: u32, nB: u32, aBase: u32, aStride: u32, bStride: u32, causal0: u32, qoff: u32, yoff: u32, scale: f32, p0: u32, p1: u32 }
@group(0) @binding(0) var<storage, read> Q: array<vec4<f16>>;
@group(0) @binding(1) var<storage, read> Kc: array<vec2<u32>>;
@group(0) @binding(2) var<storage, read> Vc: array<vec2<u32>>;
@group(0) @binding(3) var<storage, read> Kb: array<vec2<u32>>;
@group(0) @binding(4) var<storage, read> Vb: array<vec2<u32>>;
@group(0) @binding(5) var<storage, read_write> Y: array<vec4<f32>>;
${probe ? '@group(0) @binding(6) var<storage, read_write> Cnt: array<atomic<u32>>;\n@group(0) @binding(7) var<uniform> pr: P;' : '@group(0) @binding(6) var<uniform> pr: P;'}
var<workgroup> KV: array<vec4<f16>, 2048>;   // [64 keys][32], K then V, swizzled
var<workgroup> Ps: array<vec4<f16>, 1024>;   // [16 row groups][64 keys]: P of the group's four rows
fn kv(j: u32, h: u32, q: u32, isv: bool) -> vec4<f16> {
  var w = vec2<u32>(0u);
  if (j >= pr.nA + pr.nB) { return vec4<f16>(0.0); }
  if (j < pr.nA) {
    let o = (pr.aBase + h * pr.aStride + j) * 32u + q;
    if (isv) { w = Vc[o]; } else { w = Kc[o]; }
  } else {
    let o = (h * pr.bStride + j - pr.nA) * 32u + q;
    if (isv) { w = Vb[o]; } else { w = Kb[o]; }
  }
  return bitcast<vec4<f16>>(w);
}
@compute @workgroup_size(256)
fn main(@builtin(workgroup_id) wid: vec3<u32>, @builtin(local_invocation_index) t: u32) {
  let h = wid.y;
  let p0 = wid.x * 32u;
  let total = pr.nA + pr.nB;
  var kend = total;
  if (pr.causal0 != 0xffffffffu) { kend = min(total, pr.causal0 + min(p0 + 32u, pr.S)); }
  let rg = t >> 4u;
  let c = t & 15u;
  // rows 4 rg + i: position pp + i, q head 2h + (rg >> 3); their Q from vec4 qrow + 512 i on
  let pp = p0 + ((4u * rg) & 31u);
  let qrow = (pr.qoff + pp) * 512u + (2u * h + (rg >> 3u)) * 32u;
${U(4, (i) => `  var lim${i} = 0xffffffffu;`)}
  if (pr.causal0 != 0xffffffffu) {
${U(4, (i) => `    lim${i} = pr.causal0 + pp + ${i}u;`)}
  }
  // the four rows' running maximum and sum, and their outputs
  var m = vec4<f32>(-3.0e38);
  var l = vec4<f32>(0.0);
${U(4, (i) => `  var o${i}a = vec4<f32>(0.0);\n  var o${i}b = vec4<f32>(0.0);`)}
${probe ? '  var pmax = vec4<f16>(0.0);' : ''}
  // tile loads: thread t moves vec4 lq of keys lj + 8i
  let lj = t >> 5u;
  let lq = t & 31u;
${U(8, (i) => `  var kr${i} = kv(lj + ${8 * i}u, h, lq, false);`)}
  workgroupBarrier();
${flashSplit('32u', '64u')}
  var kb = 0u;
  for (; kb < kfull; kb += 64u) {
${flashSg2Tile(false, probe)}  }
  for (; kb < kend; kb += 64u) {
${flashSg2Tile(true, probe)}  }
${probe ? '  atomicMax(&Cnt[pr.p0], bitcast<u32>(f32(max(max(pmax.x, pmax.y), max(pmax.z, pmax.w)))));' : ''}
  let yh = (2u * h + (rg >> 3u)) * 32u + c;
${U(
	4,
	(i) => `  if (pp + ${i}u < pr.S) {
    let inv = select(1.0 / l.${XYZW[i]}, 0.0, l.${XYZW[i]} == 0.0);
    let yo = (pr.yoff + pp + ${i}u) * 512u + yh;
    Y[yo] = o${i}a * inv;
    Y[yo + 16u] = o${i}b * inv;
  }`
)}
}`;
}

/**
 * Q [rows, 2048] f32 times the attention scale, rounded to f16: the Q that ATTN_FLASH_SG2 reads
 * (what ATTN_FLASH_SG64 stages in shared memory, the same values). One vec4 a thread.
 */
export const Q_HALF = /* wgsl */ `
enable f16;
struct P { n4: u32, scale: f32, p0: u32, p1: u32 }
@group(0) @binding(0) var<storage, read> X: array<vec4<f32>>;
@group(0) @binding(1) var<storage, read_write> Y: array<vec4<f16>>;
@group(0) @binding(2) var<uniform> pr: P;
@compute @workgroup_size(256)
fn main(@builtin(global_invocation_id) g: vec3<u32>, @builtin(num_workgroups) nw: vec3<u32>) {
  let i = g.y * nw.x * 256u + g.x;
  if (i >= pr.n4) { return; }
  Y[i] = vec4<f16>(X[i] * pr.scale);
}`;

/** Fast mode's subgroup layout probe: each invocation's subgroup lane, size and first invocation. */
export const SUBGROUP_PROBE = /* wgsl */ `
enable subgroups;
@group(0) @binding(0) var<storage, read_write> O: array<u32>;
@compute @workgroup_size(256)
fn main(@builtin(local_invocation_index) li: u32, @builtin(subgroup_invocation_id) sid: u32,
        @builtin(subgroup_size) ssz: u32) {
  O[3u * li] = sid;
  O[3u * li + 1u] = ssz;
  // the subgroup's first invocation: consecutive invocations share a subgroup iff it is li - sid
  O[3u * li + 2u] = subgroupBroadcastFirst(li);
}`;

/** One key tile of ATTN_FLASH_F16; `masked`: the per-key causal / bounds checks (see flashSplit). */
const flashF16x32Tile = (
	masked: boolean
) => `${U(8, (i) => `    Ks[(lj + ${4 * i}u) * 32u + (lq ^ (((lj + ${4 * i}u) >> 2u) & 7u))] = kr${i};`)}
    workgroupBarrier();
    // this tile's V in flight during the scores
${U(8, (i) => `    let vr${i} = kv(kb + lj + ${4 * i}u, h, lq, true);`)}
${U(2, (i) => U(4, (j) => `    var s${i}${j} = 0.0;`))}
    for (var d = 0u; d < 32u; d++) {
      let qa = vec4<f32>(Qs[ra * PAD + d]);
      let qb = vec4<f32>(Qs[rb * PAD + d]);
${U(4, (j) => `      { let k = vec4<f32>(Ks[(4u * kq + ${j}u) * 32u + (d ^ kq)]); s0${j} += dot(qa, k); s1${j} += dot(qb, k); }`)}
    }
    // mask, partial maxima
    var ma = -3.0e38;
    var mb = -3.0e38;
${
	masked
		? U(
				4,
				(j) => `    { let key = kb + 4u * kq + ${j}u;
      if (key >= total || key > lima || pa >= pr.S) { s0${j} = -3.0e38; }
      if (key >= total || key > limb || pb >= pr.S) { s1${j} = -3.0e38; }
      ma = max(ma, s0${j}); mb = max(mb, s1${j}); }`
			)
		: U(4, (j) => `    ma = max(ma, s0${j}); mb = max(mb, s1${j});`)
}
    part[ra * 8u + kq] = ma;
    part[rb * 8u + kq] = mb;
    workgroupBarrier();
    var na = rowm[ra];
    var nb = rowm[rb];
    for (var c = 0u; c < 8u; c++) { na = max(na, part[ra * 8u + c]); nb = max(nb, part[rb * 8u + c]); }
    workgroupBarrier();
    var la = 0.0;
    var lb = 0.0;
${U(
	4,
	(j) => `    { let ea = select(exp(s0${j} - na), 0.0, s0${j} <= -1.0e38);
      let eb = select(exp(s1${j} - nb), 0.0, s1${j} <= -1.0e38);
      Ps[ra * 32u + ((4u * kq + ${j}u) ^ (rp & 3u))] = ea; Ps[rb * 32u + ((4u * kq + ${j}u) ^ (rp & 3u))] = eb; la += ea; lb += eb; }`
)}
    part[ra * 8u + kq] = la;
    part[rb * 8u + kq] = lb;
    if (kq == 0u) { mnew[ra] = na; mnew[rb] = nb; }
    workgroupBarrier();
${U(8, (i) => `    Ks[(lj + ${4 * i}u) * 32u + (lq ^ (((lj + ${4 * i}u) >> 2u) & 7u))] = vr${i};`)}
    if (t < 32u) {
      var sum = 0.0;
      for (var c = 0u; c < 8u; c++) { sum += part[t * 8u + c]; }
      let a = select(exp(rowm[t] - mnew[t]), 0.0, rowm[t] <= -1.0e38);
      rowa[t] = a;
      rowl[t] = rowl[t] * a + sum;
      rowm[t] = mnew[t];
    }
    workgroupBarrier();
    // the next tile's K in flight during P V
    if (kb + 32u < kend) {
${U(8, (i) => `      kr${i} = kv(kb + 32u + lj + ${4 * i}u, h, lq, false);`)}
    }
${U(4, (i) => `    { let a = rowa[4u * rg + ${i}u]; o${i}a *= a; o${i}b *= a; }`)}
    for (var j = 0u; j < 32u; j++) {
      let sz = (j >> 2u) & 7u;
      let va = vec4<f32>(Ks[j * 32u + (dg ^ sz)]);
      let vb = vec4<f32>(Ks[j * 32u + 16u + (dg ^ sz)]);
${U(4, (i) => `      { let pj = Ps[(4u * rg + ${i}u) * 32u + (j ^ ((2u * rg + ${i >> 1}u) & 3u))]; o${i}a += pj * va; o${i}b += pj * vb; }`)}
    }
    workgroupBarrier();
`;

/**
 * Flash attention, f16 tiles (needs shader-f16). Same contract and uniform as ATTN_FLASH.
 * Workgroup of 128 threads: 32 query rows (16 positions x the 2 q heads of kv head h), key tiles
 * of 32. Q (pre-scaled), K and V tiles live in shared memory as f16 (K/V are f16 in the cache
 * already); scores and outputs accumulate in f32. Scores: each thread 2 rows x 4 keys; P V: each
 * thread 4 rows x the vec4 columns dg, dg + 16. Row r -> position p0 + (r & 15), q head
 * 2h + (r >> 4). The K/V tile is XOR-swizzled (vec4 q of key j at j * 32 + (q ^ ((j >> 2) & 7)))
 * so a subgroup's score and P V reads hit distinct banks, and the next tile's K and this tile's V
 * are fetched into registers one phase ahead. Every output keeps the same arithmetic in the same
 * order.
 */
export const ATTN_FLASH_F16 = /* wgsl */ `
enable f16;
struct P { S: u32, nA: u32, nB: u32, aBase: u32, aStride: u32, bStride: u32, causal0: u32, qoff: u32, yoff: u32, scale: f32, p0: u32, p1: u32 }
@group(0) @binding(0) var<storage, read> Q: array<vec4<f32>>;
@group(0) @binding(1) var<storage, read> Kc: array<vec2<u32>>;
@group(0) @binding(2) var<storage, read> Vc: array<vec2<u32>>;
@group(0) @binding(3) var<storage, read> Kb: array<vec2<u32>>;
@group(0) @binding(4) var<storage, read> Vb: array<vec2<u32>>;
@group(0) @binding(5) var<storage, read_write> Y: array<vec4<f32>>;
@group(0) @binding(6) var<uniform> pr: P;
const PAD = 33u;
var<workgroup> Qs: array<vec4<f16>, 1056>;   // [32 rows][33]
var<workgroup> Ks: array<vec4<f16>, 1024>;   // [32 keys][32], K then V, swizzled
var<workgroup> Ps: array<f32, 1024>;         // [32 rows][32 keys], key k of row r at r * 32 + (k ^ ((r >> 1) & 3))
var<workgroup> part: array<f32, 256>;        // [32 rows][8] partial max / sum
var<workgroup> rowm: array<f32, 32>;
var<workgroup> rowl: array<f32, 32>;
var<workgroup> rowa: array<f32, 32>;
var<workgroup> mnew: array<f32, 32>;
fn kv(j: u32, h: u32, q: u32, isv: bool) -> vec4<f16> {
  var w = vec2<u32>(0u);
  if (j >= pr.nA + pr.nB) { return vec4<f16>(0.0); }
  if (j < pr.nA) {
    let o = (pr.aBase + h * pr.aStride + j) * 32u + q;
    if (isv) { w = Vc[o]; } else { w = Kc[o]; }
  } else {
    let o = (h * pr.bStride + j - pr.nA) * 32u + q;
    if (isv) { w = Vb[o]; } else { w = Kb[o]; }
  }
  return bitcast<vec4<f16>>(w);
}
@compute @workgroup_size(128)
fn main(@builtin(workgroup_id) wid: vec3<u32>, @builtin(local_invocation_index) t: u32) {
  let h = wid.y;
  let p0 = wid.x * 16u;
  for (var e = t; e < 1024u; e += 128u) {
    let r = e >> 5u;
    let p = p0 + (r & 15u);
    var v = vec4<f32>(0.0);
    if (p < pr.S) { v = Q[(pr.qoff + p) * 512u + (2u * h + (r >> 4u)) * 32u + (e & 31u)] * pr.scale; }
    Qs[r * PAD + (e & 31u)] = vec4<f16>(v);
  }
  if (t < 32u) { rowm[t] = -3.0e38; rowl[t] = 0.0; }
  let total = pr.nA + pr.nB;
  var kend = total;
  if (pr.causal0 != 0xffffffffu) { kend = min(total, pr.causal0 + min(p0 + 16u, pr.S)); }
  // score mapping: rows 2*rp, 2*rp+1; keys 4*kq .. 4*kq+3
  let rp = t >> 3u;
  let kq = t & 7u;
  let ra = 2u * rp;
  let rb = ra + 1u;
  let pa = p0 + (ra & 15u);
  let pb = p0 + (rb & 15u);
  var lima = 0xffffffffu;
  var limb = 0xffffffffu;
  if (pr.causal0 != 0xffffffffu) { lima = pr.causal0 + pa; limb = pr.causal0 + pb; }
  // output mapping: rows 4*rg .. 4*rg+3, vec4 columns dg and dg + 16
  let rg = t >> 4u;
  let dg = t & 15u;
${U(4, (i) => `  var o${i}a = vec4<f32>(0.0);\n  var o${i}b = vec4<f32>(0.0);`)}
  // tile loads: thread t moves vec4 lq of keys lj + 4u * i
  let lj = t >> 5u;
  let lq = t & 31u;
${U(8, (i) => `  var kr${i} = kv(lj + ${4 * i}u, h, lq, false);`)}
  workgroupBarrier();
${flashSplit('16u', '32u')}
  var kb = 0u;
  for (; kb < kfull; kb += 32u) {
${flashF16x32Tile(false)}  }
  for (; kb < kend; kb += 32u) {
${flashF16x32Tile(true)}  }
${U(
	4,
	(i) => `  { let r = 4u * rg + ${i}u;
    let p = p0 + (r & 15u);
    if (p < pr.S) {
      let l = rowl[r];
      let inv = select(1.0 / l, 0.0, l == 0.0);
      let yo = (pr.yoff + p) * 512u + (2u * h + (r >> 4u)) * 32u + dg;
      Y[yo] = o${i}a * inv;
      Y[yo + 16u] = o${i}b * inv;
    } }`
)}
}`;

// ---------------------------------------------------------------------------------- VAE

/**
 * Convolution as an implicit GEMM over time-major activations X [Tin, C] (f32), with an optional
 * snake on the input and bias / accumulation on the output:
 *   Y[(o*oa + ob), n] (+)= bias[n] + sum_{j < taps} sum_c snake(X[o*ia + ib + j*ic, c]) * W[n, j, c]
 * Inputs outside [0, Tin) read as zero. Tiles BM (outputs) x 64 (channels out) x 32, with the
 * strided thread ownership of gemmKernel.
 */
export const CONV_SHAPE: GemmShape = GEMM_SHAPE;
export const CONV_SMALL: GemmShape = GEMM_SMALL;
/**
 * `xrw`: X bound read_write, for an input and an output that are two ranges of one buffer.
 * `convT`: a transposed conv with its s phases stacked on N (N = s * OC, ldy = OC, ob signed):
 * column n of output row o goes to frame o * oa + ob + floor(n / ldy), stored only inside
 * [0, yrows), so each input frame writes its s output frames in one dispatch. The arithmetic of
 * every output is the one of its phase's dispatch.
 */
export function convKernel(
	sh: GemmShape = CONV_SHAPE,
	xrw = false,
	convT = false,
	/** Fast mode: FMA accumulation (see tileProducts). */
	fma = false
): string {
	return cached(`conv ${shapeKey(sh)} ${xrw} ${convT} ${fma}`, () =>
		convSource(sh, xrw, convT, fma)
	);
}
function convSource(sh: GemmShape, xrw: boolean, convT: boolean, fma: boolean): string {
	const { BM, BN, TM, TN, BK } = sh;
	if (TN !== 4 || (BM / TM) * (BN / TN) !== 256) throw new Error('bad conv shape');
	const P = BK / 4 + 1;
	const tnx = BN / TN;
	const tny = BM / TM;
	const aPer = (BM * BK) / 4 / 256;
	const bPer = (BN * BK) / 4 / 256;
	const vrow = BK / 4;
	return /* wgsl */ `
struct P { M: u32, N: u32, C: u32, taps: u32, Tin: u32, ia: i32, ib: i32, ic: i32, oa: u32, ob: ${convT ? 'i32' : 'u32'}, ldy: u32, flags: u32${convT ? ', yrows: u32, p0: u32, p1: u32, p2: u32' : ''} }
@group(0) @binding(0) var<storage, read> W: array<vec4<f32>>;
@group(0) @binding(1) var<storage, ${xrw ? 'read_write' : 'read'}> X: array<vec4<f32>>;
@group(0) @binding(2) var<storage, read_write> Y: array<f32>;
@group(0) @binding(3) var<storage, read> Bias: array<f32>;
@group(0) @binding(4) var<storage, read> SA: array<vec4<f32>>;
@group(0) @binding(5) var<storage, read> SB: array<vec4<f32>>;
@group(0) @binding(6) var<uniform> pr: P;
var<workgroup> As: array<vec4<f32>, ${BM * P}>;
var<workgroup> Bs: array<vec4<f32>, ${BN * P}>;
fn cstore(i: u32, n: u32, v: f32) {
  var r = v;
  if ((pr.flags & 1u) != 0u) { r += Bias[n]; }
  if ((pr.flags & 2u) != 0u) { r += Y[i]; }
  Y[i] = r;
}
// snake(x[o*ia + ib + j*ic, c0 + 4*q .. +3]) or zero outside the input
fn aload(m: u32, j: u32, c0: u32, q: u32) -> vec4<f32> {
  if (m >= pr.M) { return vec4<f32>(0.0); }
  let ti = i32(m) * pr.ia + pr.ib + i32(j) * pr.ic;
  if (ti < 0 || u32(ti) >= pr.Tin) { return vec4<f32>(0.0); }
  var a = X[((u32(ti) * pr.C + c0) >> 2u) + q];
  if ((pr.flags & 4u) != 0u) {
    let so = (c0 >> 2u) + q;
    let s = sin(SA[so] * a);
    a = a + SB[so] * s * s;
  }
  return a;
}
fn bload(n: u32, j: u32, c0: u32, q: u32) -> vec4<f32> {
  if (n >= pr.N) { return vec4<f32>(0.0); }
  return W[(((n * pr.taps + j) * pr.C + c0) >> 2u) + q];
}
@compute @workgroup_size(256)
fn main(@builtin(workgroup_id) wid: vec3<u32>, @builtin(local_invocation_index) li: u32) {
  let tx = li % ${tnx}u;
  let ty = li / ${tnx}u;
  let m0 = wid.y * ${BM}u;
  let n0 = wid.x * ${BN}u;
${U(TM, (i) => `  var acc${i} = vec4<f32>(0.0);`)}
  let ksteps = pr.C / ${BK}u;
  let steps = pr.taps * ksteps;
${U(
	aPer,
	(r) => `  let arow${r} = (li + ${r * 256}u) / ${vrow}u;
  let acol${r} = (li + ${r * 256}u) % ${vrow}u;
  var areg${r} = aload(m0 + arow${r}, 0u, 0u, acol${r});`
)}
${U(
	bPer,
	(r) => `  let brow${r} = (li + ${r * 256}u) / ${vrow}u;
  let bcol${r} = (li + ${r * 256}u) % ${vrow}u;
  var breg${r} = bload(n0 + brow${r}, 0u, 0u, bcol${r});`
)}
  for (var st = 0u; st < steps; st++) {
${U(aPer, (r) => `    As[arow${r} * ${P}u + acol${r}] = areg${r};`)}
${U(bPer, (r) => `    Bs[brow${r} * ${P}u + bcol${r}] = breg${r};`)}
    workgroupBarrier();
    let sn = st + 1u;
    if (sn < steps) {
      let j = sn / ksteps;
      let c0 = (sn - j * ksteps) * ${BK}u;
${U(aPer, (r) => `      areg${r} = aload(m0 + arow${r}, j, c0, acol${r});`)}
${U(bPer, (r) => `      breg${r} = bload(n0 + brow${r}, j, c0, bcol${r});`)}
    }
    for (var kk = 0u; kk < ${BK / 4}u; kk++) {
${U(TN, (j) => `      let b${j} = Bs[(tx + ${tnx * j}u) * ${P}u + kk];`)}
${
	fma
		? tileProducts(
				TM,
				TN,
				(i) => `As[(ty + ${tny * i}u) * ${P}u + kk]`,
				(i) => `acc${i}`,
				true
			)
		: U(
				TM,
				(i) =>
					`      { let a = As[(ty + ${tny * i}u) * ${P}u + kk]; acc${i} += vec4<f32>(dot(a, b0), dot(a, b1), dot(a, b2), dot(a, b3)); }`
			)
}
    }
    workgroupBarrier();
  }
${U(TM, (i) =>
	convT
		? `  { let m = m0 + ty + ${tny * i}u;
    if (m < pr.M) {
      let row = i32(m * pr.oa) + pr.ob;
${U(
	TN,
	(j) => `      { let n = n0 + tx + ${tnx * j}u; let f = row + i32(n / pr.ldy);
        if (n < pr.N && f >= 0 && u32(f) < pr.yrows) { cstore(u32(f) * pr.ldy + n % pr.ldy, n, acc${i}.${XYZW[j]}); } }`
)}
    } }`
		: `  { let m = m0 + ty + ${tny * i}u;
    if (m < pr.M) {
      let row = (m * pr.oa + pr.ob) * pr.ldy;
${U(TN, (j) => `      { let n = n0 + tx + ${tnx * j}u; if (n < pr.N) { cstore(row + n, n, acc${i}.${XYZW[j]}); } }`)}
    } }`
)}
}`;
}

/**
 * Snake over time-major activations [T, C] (vec4 i of the buffer has channel group i % C4), the
 * expression the conv kernels' aload() applies: x + ib * sin(a * x)^2. Applied once per element
 * ahead of a conv instead of in every tap and every output-column tile that reads it.
 * In place (X read_write) or from X into Y.
 */
export function snakeKernel(inPlace: boolean): string {
	return cached(
		`snake ${inPlace}`,
		() => /* wgsl */ `
struct P { n4: u32, C4: u32, p0: u32, p1: u32 }
${
	inPlace
		? `@group(0) @binding(0) var<storage, read_write> X: array<vec4<f32>>;
@group(0) @binding(1) var<storage, read> SA: array<vec4<f32>>;
@group(0) @binding(2) var<storage, read> SB: array<vec4<f32>>;
@group(0) @binding(3) var<uniform> pr: P;`
		: `@group(0) @binding(0) var<storage, read> X: array<vec4<f32>>;
@group(0) @binding(1) var<storage, read_write> Y: array<vec4<f32>>;
@group(0) @binding(2) var<storage, read> SA: array<vec4<f32>>;
@group(0) @binding(3) var<storage, read> SB: array<vec4<f32>>;
@group(0) @binding(4) var<uniform> pr: P;`
}
@compute @workgroup_size(256)
fn main(@builtin(global_invocation_id) g: vec3<u32>, @builtin(num_workgroups) nw: vec3<u32>) {
  let i = g.y * nw.x * 256u + g.x;
  if (i >= pr.n4) { return; }
  let so = i % pr.C4;
  var a = X[i];
  let s = sin(SA[so] * a);
  a = a + SB[so] * s * s;
  ${inPlace ? 'X' : 'Y'}[i] = a;
}`
	);
}

/**
 * The decoder's last convolution (C -> 2 channels, the input already through its snake): one
 * output frame (both channels) per thread instead of a 64-column GEMM tile that is 97% padding.
 * Same uniform and accumulation as convKernel: taps in order, channels in vec4 groups in order,
 * inputs outside [0, Tin) as zero vectors, then the bias, then the accumulation into Y.
 */
export const CONV_OUT2 = /* wgsl */ `
struct P { M: u32, N: u32, C: u32, taps: u32, Tin: u32, ia: i32, ib: i32, ic: i32, oa: u32, ob: u32, ldy: u32, flags: u32 }
@group(0) @binding(0) var<storage, read> W: array<vec4<f32>>;
@group(0) @binding(1) var<storage, read> X: array<vec4<f32>>;
@group(0) @binding(2) var<storage, read_write> Y: array<f32>;
@group(0) @binding(3) var<storage, read> Bias: array<f32>;
@group(0) @binding(4) var<uniform> pr: P;
fn cstore(i: u32, n: u32, v: f32) {
  var r = v;
  if ((pr.flags & 1u) != 0u) { r += Bias[n]; }
  if ((pr.flags & 2u) != 0u) { r += Y[i]; }
  Y[i] = r;
}
@compute @workgroup_size(256)
fn main(@builtin(global_invocation_id) g: vec3<u32>, @builtin(num_workgroups) nw: vec3<u32>) {
  let m = g.y * nw.x * 256u + g.x;
  if (m >= pr.M) { return; }
  let C4 = pr.C >> 2u;
  var acc = vec4<f32>(0.0);
  for (var j = 0u; j < pr.taps; j++) {
    let ti = i32(m) * pr.ia + pr.ib + i32(j) * pr.ic;
    let inside = ti >= 0 && u32(ti) < pr.Tin;
    for (var q = 0u; q < C4; q++) {
      var a = vec4<f32>(0.0);
      if (inside) { a = X[u32(ti) * C4 + q]; }
      let b0 = W[j * C4 + q];
      let b1 = W[(pr.taps + j) * C4 + q];
      acc += vec4<f32>(dot(a, b0), dot(a, b1), 0.0, 0.0);
    }
  }
  let row = (m * pr.oa + pr.ob) * pr.ldy;
  cstore(row, 0u, acc.x);
  cstore(row + 1u, 1u, acc.y);
}`;
