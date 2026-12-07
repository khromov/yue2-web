// Fast mode's self-test: before fast mode trusts a kernel family on this device, it compiles it
// inside an error scope and runs a tiny case against the exact kernel. A compile or validation
// error, a non-finite result or a deviation far beyond rounding (a driver that breaks the
// subgroup assumptions, say) turns that family off: fast mode then uses the exact kernel for it.

import { p } from './gpu';
import {
	ATTN_COMBINE,
	ATTN_DECODE,
	ATTN_DECODE_SG,
	ATTN_FLASH_F16_64,
	ATTN_FLASH_SG64,
	DECODE_CHUNK,
	rowWords
} from './kernels';
import type { Backbone, FastFamily } from './model';
import type { QWeight } from './weights';

/** Largest relative RMS difference from the exact kernel a family may show (rounding is ~1e-5). */
const TOLERANCE: Record<FastFamily, number> = { flash: 2e-3, decode: 1e-4, gemv: 1e-4, gemm: 1e-4 };

function relRms(a: Float32Array, b: Float32Array): number {
	let d = 0;
	let n = 0;
	for (let i = 0; i < a.length; i++) {
		d += (a[i] - b[i]) ** 2;
		n += b[i] ** 2;
	}
	const r = Math.sqrt(d / Math.max(n, 1e-30));
	return Number.isFinite(r) ? r : Infinity;
}

/** Deterministic random words: f16 pairs in [0.25, 4) with random signs, or raw bits. */
function words(n: number, seed: number, f16: boolean): Uint32Array {
	let s = seed >>> 0;
	const next = () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0);
	const half = () => {
		const r = next();
		return ((r >>> 31) << 15) | ((13 + ((r >>> 20) & 3)) << 10) | (r & 1023);
	};
	const w = new Uint32Array(n);
	for (let i = 0; i < n; i++) w[i] = f16 ? half() | (half() << 16) : next();
	return w;
}

function floats(n: number, seed: number): Float32Array {
	let s = seed >>> 0;
	return Float32Array.from({ length: n }, () => {
		s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
		return s / 2 ** 31 - 1;
	});
}

/**
 * Check every fast family `lm` would use on this device; returns the ones that failed (also
 * recorded in lm.fastBroken). Runs with fast mode on and restores the caller's setting.
 */
export async function checkFastKernels(lm: Backbone): Promise<FastFamily[]> {
	const gpu = lm.gpu;
	const was = lm.fast;
	lm.fast = true;
	lm.fastBroken.clear();
	const want = lm.fastPaths();
	const failed: FastFamily[] = [];
	const bufs: GPUBuffer[] = [];
	const upload = (data: Uint32Array | Float32Array, name: string) => {
		const b = gpu.buffer(Math.max(256, data.byteLength), name);
		gpu.write(b, 0, data);
		bufs.push(b);
		return b;
	};
	const scratch = (bytes: number, name: string) => {
		const b = gpu.buffer(Math.max(256, bytes), name);
		bufs.push(b);
		return b;
	};
	/** NaN in every float of `b` before a run: an output a kernel fails to write cannot pass. */
	const poison = (b: GPUBuffer) => gpu.write(b, 0, new Uint32Array(b.size / 4).fill(0x7fc00000));
	/** Run fast and exact through `run` inside error scopes; a failure turns the family off. */
	const check = async (family: FastFamily, run: (fast: boolean) => Promise<Float32Array>) => {
		let why = '';
		gpu.device.pushErrorScope('internal');
		gpu.device.pushErrorScope('validation');
		try {
			const exact = await run(false);
			const fast = await run(true);
			const r = relRms(fast, exact);
			if (!(r <= TOLERANCE[family])) why = `differs from the exact kernel (rel. RMS ${r})`;
		} catch (e) {
			why = e instanceof Error ? e.message : String(e);
		}
		const v = await gpu.device.popErrorScope();
		const i = await gpu.device.popErrorScope();
		if (v || i) why = (v ?? i)!.message;
		if (why) {
			if (!gpu.destroyed) gpu.discard();
			failed.push(family);
			console.warn(
				`Fast mode: the ${family} kernels fail on this GPU (${why}); using the exact ones.`
			);
		}
	};
	try {
		if (want.flash === 'sg64') {
			// unmasked over both key sources, partial query and key tiles
			const S = 40;
			const nA = 30;
			const q = upload(floats(S * 2048, 1), 'fastcheck.q');
			const ka = upload(words(8 * nA * 64, 2, true), 'fastcheck.ka');
			const va = upload(words(8 * nA * 64, 3, true), 'fastcheck.va');
			const kb = upload(words(8 * S * 64, 4, true), 'fastcheck.kb');
			const vb = upload(words(8 * S * 64, 5, true), 'fastcheck.vb');
			const y = scratch(S * 2048 * 4, 'fastcheck.y');
			const prm = p(S, nA, S, 0, nA, S, 0xffffffff, 0, 0, ['f', 1 / Math.sqrt(128)], 0, 0);
			await check('flash', async (fast) => {
				poison(y);
				gpu.dispatch(
					fast ? ATTN_FLASH_SG64 : ATTN_FLASH_F16_64,
					[q, ka, va, kb, vb, y],
					prm,
					[Math.ceil(S / 32), 8],
					'fastcheck'
				);
				return gpu.readF32(y, 0, S * 2048);
			});
		}
		if (want.decodeAttention === 'subgroups') {
			// two queries over one and three chunks
			const lens = [5, 300];
			const rows = 512;
			const q = upload(floats(2 * 2048, 6), 'fastcheck.q');
			const k = upload(words(2 * 8 * rows * 64, 7, true), 'fastcheck.k');
			const v = upload(words(2 * 8 * rows * 64, 8, true), 'fastcheck.v');
			const info = upload(Uint32Array.of(0, lens[0] - 1, 8 * rows, lens[1] - 1), 'fastcheck.info');
			const nch = Math.ceil(Math.max(...lens) / DECODE_CHUNK);
			const part = scratch(2 * 16 * nch * 130 * 4, 'fastcheck.part');
			const y = scratch(2 * 2048 * 4, 'fastcheck.y');
			await check('decode', async (fast) => {
				poison(part);
				poison(y);
				gpu.dispatch(
					fast ? ATTN_DECODE_SG : ATTN_DECODE,
					[q, k, v, info, part],
					p(DECODE_CHUNK, nch, rows, ['f', 1 / Math.sqrt(128)]),
					[nch, 8, 2],
					'fastcheck'
				);
				gpu.dispatch(ATTN_COMBINE, [part, y], p(nch, 0, 0, 0), [16, 2], 'fastcheck');
				return gpu.readF32(y, 0, 2 * 2048);
			});
		}
		// the matrix kernels on synthetic Q6_K weights (scales 2^-10): GEMV at 1 and 3 streams, GEMM
		// N = 4096: the GEMV takes R = 4 at one stream and 2 at three, as on the real matrices
		const K = 2048;
		const N = 4096;
		const rw = rowWords('q6k', K);
		const raw = words(N * rw, 9, false);
		for (let i = 52; i < raw.length; i += 53) raw[i] = 0x3a800000;
		const wb = upload(raw, 'fastcheck.w');
		const w: QWeight = { fmt: 'q6k', K, N, rw, parts: [{ buf: wb, row0: 0, rows: N }] };
		const x = upload(floats(64 * K, 10), 'fastcheck.x');
		// (the GEMM check covers GEMM_FAST: 64 rows x 4096 outputs is 32 of its tiles)
		const y = scratch(64 * N * 4, 'fastcheck.y');
		// smallGrid 0: the large tiles even on this small grid (both modes)
		const mm = async (fast: boolean, M: number) => {
			const grid = lm.smallGrid;
			lm.fast = fast;
			lm.smallGrid = 0;
			poison(y);
			try {
				lm.mm(w, x, 0, K, M, y, 0, N);
			} finally {
				lm.fast = true;
				lm.smallGrid = grid;
			}
			return gpu.readF32(y, 0, M * N);
		};
		await check('gemv', async (fast) => {
			const a = await mm(fast, 1);
			const b = await mm(fast, 3);
			const out = new Float32Array(a.length + b.length);
			out.set(a);
			out.set(b, a.length);
			return out;
		});
		await check('gemm', (fast) => mm(fast, 64));
	} finally {
		for (const b of bufs) gpu.free(b);
		for (const f of failed) lm.fastBroken.add(f);
		lm.fast = was;
	}
	return failed;
}
