// Fast mode's self-test, run the first time fast mode is turned on (never with it off): before
// fast mode trusts a kernel family on this device, it compiles every variant of the family that
// a run can dispatch inside error scopes and runs a tiny case against the exact kernel. A compile
// or validation error, a non-finite result or a deviation far beyond rounding (a driver that
// breaks the subgroup assumptions, say) turns that family off: fast mode then uses the exact
// kernel for it. A device lost during the test (a driver crash or hang) is remembered for the GPU
// (in memory and in IndexedDB), and fast mode stays off on it.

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

/** Bumped when the fast kernels change: a GPU marked as crashing gets tested again. */
const FAST_KERNELS_VERSION = 1;
const DB = 'yue2-webgpu-gguf';
const STORE = 'fastcheck';
/** GPUs whose device was lost during the test, in this worker (adapter descriptions). */
const crashed = new Set<string>();

/** The persisted test state of a GPU ('running' while a test is in flight, 'crashed'). */
async function stored(adapter: string, value?: string | null): Promise<string | undefined> {
	if (typeof indexedDB === 'undefined') return undefined;
	try {
		const db = await new Promise<IDBDatabase>((res, rej) => {
			const r = indexedDB.open(DB, 1);
			r.onupgradeneeded = () => r.result.createObjectStore(STORE);
			r.onsuccess = () => res(r.result);
			r.onerror = () => rej(r.error ?? new Error('IndexedDB open failed'));
		});
		const key = `${FAST_KERNELS_VERSION}|${adapter}`;
		const out = await new Promise<string | undefined>((res, rej) => {
			const tx = db.transaction(STORE, value === undefined ? 'readonly' : 'readwrite');
			const st = tx.objectStore(STORE);
			const r =
				value === undefined ? st.get(key) : value === null ? st.delete(key) : st.put(value, key);
			tx.oncomplete = () => res(value === undefined ? (r.result as string | undefined) : undefined);
			tx.onerror = () => rej(tx.error ?? new Error('IndexedDB transaction failed'));
		});
		db.close();
		return out;
	} catch {
		return undefined;
	}
}

/**
 * Make fast mode usable on `lm`'s device: the subgroup probe (`probe`), then checkFastKernels,
 * once per Backbone. A GPU that lost its device during an earlier test (in this worker, or in a
 * test that never finished before a reload) keeps every family off. A device lost now is
 * remembered and reported as an error: the session starts a new engine for the next run.
 */
export async function enableFastMode(lm: Backbone, probe: () => Promise<void>): Promise<void> {
	if (lm.fastReady) return;
	const gpu = lm.gpu;
	const adapter = gpu.info.adapter;
	const all: FastFamily[] = ['flash', 'decode', 'gemv', 'gemm'];
	const prior = crashed.has(adapter) ? 'crashed' : await stored(adapter);
	if (prior) {
		// 'running': a test began and never finished (the page crashed or hung with it)
		crashed.add(adapter);
		if (prior !== 'crashed') await stored(adapter, 'crashed');
		for (const f of all) lm.fastBroken.add(f);
		lm.fastReady = true;
		console.warn(
			'Fast mode: an earlier test of its kernels stopped this GPU; using the exact ones.'
		);
		return;
	}
	await stored(adapter, 'running');
	try {
		await probe();
		await checkFastKernels(lm);
	} catch (e) {
		// a device lost mid-test fails the test's next allocation: reported below, like a loss
		// the test ran through
		if (!gpu.lost) {
			// any other failure did not stop the GPU: no crash to remember ('running' would read as
			// one at the next load), and the test is not done: the exact kernels until it is
			lm.fastReady = false;
			await stored(adapter, null);
			throw e;
		}
	}
	if (gpu.lost) {
		crashed.add(adapter);
		await stored(adapter, 'crashed');
		throw new Error(
			`The GPU stopped while fast mode tested its kernels (${gpu.lost}). Fast mode now stays off on this GPU (the exact kernels); try again.`
		);
	}
	await stored(adapter, null);
}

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
	lm.fastReady = true;
	const want = lm.fastPaths();
	const variants = lm.fastVariants();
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
	/**
	 * Compile every variant of the family a run can dispatch, then run fast and exact through
	 * `run`, all inside error scopes; a failure turns the family off.
	 */
	const check = async (family: FastFamily, run: (fast: boolean) => Promise<Float32Array>) => {
		let why = '';
		gpu.device.pushErrorScope('internal');
		gpu.device.pushErrorScope('validation');
		try {
			await gpu.warm(variants[family].map((code) => [code, `fast.${family}`]));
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
			const nA = 70;
			const q = upload(floats(S * 2048, 1), 'fastcheck.q');
			const ka = upload(words(8 * nA * 64, 2, true), 'fastcheck.ka');
			const va = upload(words(8 * nA * 64, 3, true), 'fastcheck.va');
			const kb = upload(words(8 * S * 64, 4, true), 'fastcheck.kb');
			const vb = upload(words(8 * S * 64, 5, true), 'fastcheck.vb');
			const y = scratch(2 * S * 2048 * 4, 'fastcheck.y');
			const scale: ['f', number] = ['f', 1 / Math.sqrt(128)];
			// then causal like a prefill: S positions after nA - S cached rows, keys from the cache
			const unmasked = p(S, nA, S, 0, nA, S, 0xffffffff, 0, 0, scale, 0, 0);
			const causal = p(S, nA, 0, 0, nA, S, nA - S, 0, S, scale, 0, 0);
			await check('flash', async (fast) => {
				poison(y);
				for (const prm of [unmasked, causal])
					gpu.dispatch(
						fast ? ATTN_FLASH_SG64 : ATTN_FLASH_F16_64,
						[q, ka, va, kb, vb, y],
						prm,
						[Math.ceil(S / 32), 8],
						'fastcheck'
					);
				return gpu.readF32(y, 0, 2 * S * 2048);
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
		// the matrix kernels on synthetic weights in each format (scales 2^-10): N = 4100 outputs, so
		// the GEMV takes R = 4 at one or two streams and 2 at three with a partial last group, and
		// GEMM_FAST a partial last tile (64 rows x 4100 outputs is 33 of its tiles)
		const K = 2048;
		const N = 4100;
		const weight = (fmt: 'q6k' | 'q8' | 'f32', seed: number): QWeight => {
			const rw = rowWords(fmt, K);
			let raw: Uint32Array | Float32Array;
			if (fmt === 'f32') raw = floats(N * K, seed);
			else {
				raw = words(N * rw, seed, false);
				if (fmt === 'q6k') for (let i = 52; i < raw.length; i += 53) raw[i] = 0x3a800000;
				else
					for (let r = 0; r < N; r++) for (let i = K / 4; i < rw; i++) raw[r * rw + i] = 0x14001400;
			}
			const buf = upload(raw, `fastcheck.w.${fmt}`);
			return { fmt, K, N, rw, parts: [{ buf, row0: 0, rows: N }] };
		};
		const ws = { q6k: weight('q6k', 9), q8: weight('q8', 11), f32: weight('f32', 12) };
		const x = upload(floats(64 * K, 10), 'fastcheck.x');
		const y = scratch(64 * N * 4, 'fastcheck.y');
		// smallGrid 0: the large tiles even on this small grid (both modes)
		const mm = async (fast: boolean, w: QWeight, M: number) => {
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
		const concat = (parts: Float32Array[]) => {
			const out = new Float32Array(parts.reduce((n, a) => n + a.length, 0));
			let o = 0;
			for (const a of parts) {
				out.set(a, o);
				o += a.length;
			}
			return out;
		};
		await check('gemv', async (fast) =>
			concat([
				await mm(fast, ws.q6k, 1),
				await mm(fast, ws.q6k, 2),
				await mm(fast, ws.q6k, 3),
				await mm(fast, ws.q8, 1),
				await mm(fast, ws.f32, 1)
			])
		);
		await check('gemm', async (fast) =>
			concat([await mm(fast, ws.q6k, 64), await mm(fast, ws.q8, 64)])
		);
	} finally {
		for (const b of bufs) gpu.free(b);
		for (const f of failed) lm.fastBroken.add(f);
		lm.fast = was;
	}
	return failed;
}
