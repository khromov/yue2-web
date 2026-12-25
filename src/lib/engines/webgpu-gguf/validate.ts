// Validation against yue2.cpp reference dumps and benchmarks of the webgpu-gguf engine.
// Driven by the dev page src/routes/dev/webgpu-gguf (and tools/webgpu-gguf/run-validate.mjs);
// the dumps come from tools/webgpu-gguf/make-reference.mjs.

import type { DecoderId, ModelFamily } from '../../yue2/backend';
import { PHASES, type Phase } from '../../yue2/constants';
import { distribution, draw, type SamplingParams } from '../../yue2/sampling';
import { WebGpuGgufBackend } from './engine';

export interface Metrics {
	cos: number;
	maxAbs: number;
	relRms: number;
	argmax?: [number, number];
	n: number;
}

export function compare(got: ArrayLike<number>, ref: ArrayLike<number>, argmax = false): Metrics {
	if (got.length !== ref.length)
		throw new Error(`compare: ${got.length} values against a reference of ${ref.length}`);
	const n = got.length;
	let dot = 0,
		ga = 0,
		ra = 0,
		err = 0,
		mx = 0,
		ag = 0,
		ar = 0;
	for (let i = 0; i < n; i++) {
		const a = got[i];
		const b = ref[i];
		dot += a * b;
		ga += a * a;
		ra += b * b;
		const d = Math.abs(a - b);
		err += d * d;
		if (!(d <= mx)) mx = d; // NaN propagates
		if (a > got[ag]) ag = i;
		if (b > ref[ar]) ar = i;
	}
	const m: Metrics = {
		cos: dot / Math.sqrt(ga * ra),
		maxAbs: mx,
		relRms: Math.sqrt(err / Math.max(1e-30, ra)),
		n
	};
	if (argmax) m.argmax = [ag, ar];
	return m;
}

type Log = (s: string) => void;

async function fetchBin(base: string, name: string): Promise<ArrayBuffer> {
	const r = await fetch(`${base}/${name}`);
	if (!r.ok) throw new Error(`${r.status} fetching ${base}/${name}`);
	return r.arrayBuffer();
}
const f32 = async (b: string, n: string) => new Float32Array(await fetchBin(b, n));
const i32 = async (b: string, n: string) => new Int32Array(await fetchBin(b, n));

export interface Manifest {
	lm: { name: string; model: ModelFamily; quant: string; seqs: number; vocab: number }[];
	nar: { name: string; model: ModelFamily; quant: string; T: number; arLen: number; t: number }[];
	vae: { name: string; decoder: DecoderId; T: number; samples: number }[];
	rs: {
		name: string;
		T: number;
		offsets: number[];
		win: number;
		decoders: Record<string, string>;
	}[];
}

export async function manifest(ref: string): Promise<Manifest> {
	const r = await fetch(`${ref}/manifest.json`);
	if (!r.ok) throw new Error(`No reference manifest at ${ref}`);
	return (await r.json()) as Manifest;
}

const fmt = (m: Metrics) =>
	`cos ${m.cos.toFixed(6)}  maxAbs ${m.maxAbs.toExponential(2)}  relRms ${m.relRms.toExponential(2)}` +
	(m.argmax ? `  argmax ${m.argmax[0]}/${m.argmax[1]}` : '');

/** AR logits: prefill of every sequence but its last id (full vocabulary), then one batched step. */
export async function validateLM(
	b: WebGpuGgufBackend,
	ref: string,
	model: ModelFamily,
	quant: string,
	log: Log
) {
	const man = await manifest(ref);
	const c = man.lm.find((e) => e.model === model && e.quant === quant);
	if (!c) throw new Error(`No LM reference for ${model} ${quant}`);
	const out: Record<string, Metrics> = {};
	await b.loadAR(model, quant, (pr) =>
		log(`${pr.label} ${((100 * pr.loaded) / Math.max(1, pr.total)).toFixed(0)}%`)
	);
	log(`AR loaded: ${JSON.stringify(b.stats.load)}`);
	const seqs: Int32Array[] = [];
	for (let i = 0; i < c.seqs; i++) seqs.push(await i32(ref, `${c.name}_ids_${i}.i32`));
	// rows for the longest sequence (one of them prefills past a 2048-token chunk) plus the steps below
	const longest = Math.max(...seqs.map((x) => x.length));
	await b.kvConfigure(c.seqs, Math.ceil((longest + 8) / 256) * 256);
	const V = c.vocab;
	const t0 = performance.now();
	for (let i = 0; i < c.seqs; i++) {
		b.kvTrim(i, 0);
		const got = await b.arForward(i, seqs[i].subarray(0, seqs[i].length - 1), 0, V);
		const refl = await f32(ref, `${c.name}-s${i}_prefill_0_logits.bin`);
		out[`prefill-${i} (${seqs[i].length - 1} tok)`] = compare(got, refl, true);
	}
	log(`prefills ${(performance.now() - t0).toFixed(0)} ms`);
	const last = Int32Array.from(seqs, (s) => s[s.length - 1]);
	const sets = Int32Array.from(seqs, (_, i) => i);
	// keep a copy of the caches to also check the windowed head on the same step
	const got = await b.arForwardBatch(last, sets, 0, V);
	for (let i = 0; i < c.seqs; i++) {
		const refl = await f32(ref, `${c.name}-s${i}_decode_0_logits.bin`);
		out[`decode-${i} (batch of ${c.seqs})`] = compare(got.subarray(i * V, (i + 1) * V), refl, true);
	}
	// Windowed head on a fresh single step must equal the slice of a full-vocabulary step
	for (let i = 0; i < c.seqs; i++) b.kvTrim(i, seqs[i].length - 1);
	const { row0, rows } = PHASES.semantic;
	const win = await b.arForwardBatch(last, sets, row0, rows);
	for (let i = 0; i < c.seqs; i++) {
		const m = compare(
			win.subarray(i * rows, (i + 1) * rows),
			got.subarray(i * V + row0, i * V + row0 + rows)
		);
		out[`window-${i} vs full`] = m;
	}
	// kvConfigure keeps the surviving sets' rows: step a copy of set 0 before resizing, then set 0
	// itself after shrinking to one set and after growing again; all three must be identical.
	const L0 = b.kvLength(0);
	const tok = Int32Array.of(160001);
	const direct = await b.arForwardBatch(tok, Int32Array.of(0), row0, rows);
	b.kvTrim(0, L0);
	await b.kvCopy(0, 1);
	const before = await b.arForwardBatch(tok, Int32Array.of(1), row0, rows);
	out['kv copy: copied set steps like the source'] = compare(before, direct);
	await b.kvConfigure(1, 2048);
	const shrunk = await b.arForwardBatch(tok, Int32Array.of(0), row0, rows);
	await b.kvConfigure(c.seqs, Math.ceil((longest + 8) / 256) * 256 + 1024);
	b.kvTrim(0, L0);
	const grown = await b.arForwardBatch(tok, Int32Array.of(0), row0, rows);
	out['kv resize: shrink keeps rows'] = compare(shrunk, before);
	out['kv resize: grow keeps rows'] = compare(grown, before);
	for (const [k, m] of Object.entries(out)) log(`  ${k}: ${fmt(m)}`);
	return out;
}

/** NAR velocity on the reference prefixes and states. */
export async function validateNAR(
	b: WebGpuGgufBackend,
	ref: string,
	model: ModelFamily,
	quant: string,
	log: Log
) {
	const man = await manifest(ref);
	const cases = man.nar.filter((e) => e.model === model && e.quant === quant);
	if (!cases.length) throw new Error(`No NAR reference for ${model} ${quant}`);
	const out: Record<string, Metrics> = {};
	await b.loadAR(model, quant);
	const rows = Math.ceil(Math.max(...cases.map((c) => c.arLen)) / 256) * 256;
	await b.kvConfigure(cases.length, rows);
	for (let i = 0; i < cases.length; i++) {
		const ids = await i32(ref, `${cases[i].name}_ids.i32`);
		b.kvTrim(i, 0);
		await b.arForward(i, ids, PHASES.semantic.row0, PHASES.semantic.rows);
	}
	await b.unloadAR();
	await b.loadNAR(model, quant);
	for (let i = 0; i < cases.length; i++) {
		const c = cases[i];
		const x = await f32(ref, `${c.name}_x.f32`);
		const t0 = performance.now();
		const v = await b.narVelocity(x, c.T, c.arLen, i, c.t);
		const ms = performance.now() - t0;
		const refv = await f32(ref, `${c.name}_v.f32`);
		out[`${c.name} (T=${c.T}, prefix ${c.arLen}, ${ms.toFixed(0)} ms)`] = compare(v, refv);
	}
	await b.unloadNAR();
	await b.kvFree();
	for (const [k, m] of Object.entries(out)) log(`  ${k}: ${fmt(m)}`);
	return out;
}

/** m-a-p VAE against yue2.cpp (which stops 64 samples short and keeps F16 weights). */
export async function validateVAE(b: WebGpuGgufBackend, ref: string, log: Log) {
	const man = await manifest(ref);
	const out: Record<string, Metrics> = {};
	await b.loadVAE('map-vae');
	for (const c of man.vae) {
		const lat = await f32(ref, `${c.name}_lat.f32`);
		const t0 = performance.now();
		const audio = await b.vaeDecode(lat, c.T);
		const ms = performance.now() - t0;
		const refa = await f32(ref, `${c.name}_audio.f32`);
		const total = c.T * 1920;
		const keep = c.samples - 4096; // the last few ms differ (output_padding), see vae.ts
		for (let ch = 0; ch < 2; ch++) {
			out[`${c.name} ch${ch} (T=${c.T}, ${ms.toFixed(0)} ms)`] = compare(
				audio.subarray(ch * total, ch * total + keep),
				refa.subarray(ch * c.samples, ch * c.samples + keep)
			);
		}
	}
	for (const [k, m] of Object.entries(out)) log(`  ${k}: ${fmt(m)}`);
	return out;
}

/** Ruach Studio's reference excerpts (exact halo, float32): RS x3 v1, v2 and Standard. */
export async function validateRS(b: WebGpuGgufBackend, ref: string, decoder: DecoderId, log: Log) {
	const man = await manifest(ref);
	const c = man.rs[0];
	if (!c) throw new Error('No RS reference');
	const which = c.decoders[decoder];
	if (!which)
		throw new Error(
			`The reference has no ${decoder}: make it again (make-reference.mjs --only rs --rs-npz …)`
		);
	const out: Record<string, Metrics> = {};
	await b.loadVAE(decoder);
	const lat = await f32(ref, 'rs_lat.f32');
	const t0 = performance.now();
	const audio = await b.vaeDecode(lat, c.T);
	const ms = performance.now() - t0;
	const ex = await f32(ref, `rs_${which}_excerpts.f32`);
	const total = c.T * 1920;
	const names = ['start', 'seam 1', 'seam 2', 'last tile', 'end'];
	c.offsets.forEach((o, k) => {
		for (let ch = 0; ch < 2; ch++) {
			const got = audio.subarray(ch * total + o, ch * total + o + c.win);
			const r = ex.subarray((k * 2 + ch) * c.win, (k * 2 + ch + 1) * c.win);
			out[`${decoder} ${names[k]} ch${ch}`] = compare(got, r);
		}
	});
	log(`  decode of ${c.T} frames in tiles of ${b.vaeCore} frames: ${ms.toFixed(0)} ms`);
	for (const [k, m] of Object.entries(out)) log(`  ${k}: ${fmt(m)}`);
	return out;
}

// ---------------------------------------------------------------------------------- benchmarks

function randomIds(n: number, lo: number, hi: number, seed = 1) {
	let s = seed;
	return Int32Array.from({ length: n }, () => {
		s = (Math.imul(s, 1103515245) + 12345) >>> 0;
		return lo + (s % (hi - lo));
	});
}

export interface BenchResult {
	[k: string]: number | string;
}

export async function benchAR(b: WebGpuGgufBackend, model: ModelFamily, quant: string, log: Log) {
	const r: BenchResult = {};
	b.gpu.resetPeak();
	await b.loadAR(model, quant);
	r.arLoadMs = Math.round(b.stats.load!.ms);
	const { row0, rows } = PHASES.semantic;
	const prompt = randomIds(1000, 200, 150000);
	await b.kvConfigure(3, 2048);
	// warm-up (pipelines compile)
	await b.arForward(0, prompt.subarray(0, 64), row0, rows);
	b.kvTrim(0, 0);
	let t0 = performance.now();
	await b.arForward(0, prompt, row0, rows);
	const pms = performance.now() - t0;
	r.prefillTokPerS = Math.round((prompt.length / pms) * 1000);
	log(`prefill 1000 tokens: ${pms.toFixed(0)} ms (${r.prefillTokPerS} tok/s)`);
	await b.kvCopy(0, 1);
	await b.kvCopy(0, 2);
	for (const n of [1, 2, 3]) {
		const sets = Int32Array.from({ length: n }, (_, i) => i);
		const tok = Int32Array.from({ length: n }, () => 160000);
		await b.arForwardBatch(tok, sets, row0, rows);
		const steps = 24;
		t0 = performance.now();
		for (let i = 0; i < steps; i++) await b.arForwardBatch(tok, sets, row0, rows);
		const ms = (performance.now() - t0) / steps;
		r[`decodeMs_${n}set`] = +ms.toFixed(2);
		log(`decode ${n} set(s) at ~1000 rows: ${ms.toFixed(2)} ms/step`);
	}
	r.peakGpuMB = Math.round(b.gpu.peak / 2 ** 20);
	return r;
}

/** NAR evaluation time at several T over a prefix of `prefix` rows (filled by the AR first). */
/** Decode ms/step with and without the decode fusions, interleaved so contention hits both. */
export async function benchDecodeAB(
	b: WebGpuGgufBackend,
	model: ModelFamily,
	quant: string,
	log: Log
) {
	const { row0, rows } = PHASES.semantic;
	await b.loadAR(model, quant);
	await b.kvConfigure(3, 2048);
	b.kvTrim(0, 0);
	await b.arForward(0, randomIds(1000, 200, 150000), row0, rows);
	await b.kvCopy(0, 1);
	await b.kvCopy(0, 2);
	const { GEMV_TUNE } = await import('./kernels');
	const variants: [string, { norm: boolean; swiglu: boolean }, boolean][] = [
		['plain', { norm: false, swiglu: false }, false],
		['x in shared', { norm: false, swiglu: false }, true],
		['swiglu', { norm: false, swiglu: true }, false],
		['norm+swiglu', { norm: true, swiglu: true }, false]
	];
	const best: Record<string, number> = {};
	for (let round = 0; round < 4; round++)
		for (const n of [1, 3])
			for (const [name, f, xsh] of variants) {
				b.lm.fuse = f;
				GEMV_TUNE.xshared = xsh;
				const sets = Int32Array.from({ length: n }, (_, i) => i);
				const tok = Int32Array.from({ length: n }, () => 160000);
				for (let i = 0; i < n; i++) b.kvTrim(i, 1000);
				await b.arForwardBatch(tok, sets, row0, rows);
				const t0 = performance.now();
				for (let i = 0; i < 8; i++) await b.arForwardBatch(tok, sets, row0, rows);
				const ms = (performance.now() - t0) / 8;
				const k = `${name} ${n} set(s)`;
				best[k] = Math.min(best[k] ?? Infinity, +ms.toFixed(2));
			}
	b.lm.fuse = { norm: false, swiglu: false };
	GEMV_TUNE.xshared = false;
	for (const [k, v] of Object.entries(best)) log(`  ${k}: ${v} ms/step (best of 4)`);
	return best;
}

export async function benchNAR(
	b: WebGpuGgufBackend,
	model: ModelFamily,
	quant: string,
	Ts: number[],
	prefix: number,
	log: Log,
	reps = 2
) {
	const r: BenchResult = {};
	await b.loadAR(model, quant);
	await b.kvConfigure(1, Math.ceil(prefix / 256) * 256);
	b.kvTrim(0, 0);
	await b.arForward(
		0,
		randomIds(prefix, 200, 150000, 7),
		PHASES.semantic.row0,
		PHASES.semantic.rows
	);
	await b.unloadAR();
	b.gpu.resetPeak();
	await b.loadNAR(model, quant);
	for (const T of Ts) {
		const x = new Float32Array(T * 64).map((_, i) => Math.sin(i * 0.37));
		await b.narVelocity(x, T, prefix, 0, 0.5); // warm-up (+ tables)
		const t0 = performance.now();
		for (let i = 0; i < reps; i++) await b.narVelocity(x, T, prefix, 0, 0.5);
		const ms = (performance.now() - t0) / reps;
		r[`narMs_T${T}`] = Math.round(ms);
		log(`NAR T=${T} prefix ${prefix}: ${ms.toFixed(0)} ms/eval`);
	}
	r.peakGpuMB = Math.round(b.gpu.peak / 2 ** 20);
	await b.unloadNAR();
	await b.kvFree();
	return r;
}

export async function benchVAE(
	b: WebGpuGgufBackend,
	decoder: DecoderId,
	seconds: number,
	log: Log
) {
	const r: BenchResult = {};
	b.gpu.resetPeak();
	await b.loadVAE(decoder);
	const T = seconds * 25;
	const lat = new Float32Array(T * 64).map((_, i) => Math.sin(i * 0.11) * 0.8);
	await b.vaeDecode(lat.subarray(0, 64 * 100), 100);
	const t0 = performance.now();
	await b.vaeDecode(lat, T);
	const s = (performance.now() - t0) / 1000;
	r[`vaeSecPerMin_${decoder}`] = +((s * 60) / seconds).toFixed(2);
	r[`vaePeakGpuMB_${decoder}`] = Math.round(b.gpu.peak / 2 ** 20);
	log(
		`VAE ${decoder}: ${seconds} s of audio in ${s.toFixed(2)} s (${r[`vaeSecPerMin_${decoder}`]} s per minute)`
	);
	await b.unloadVAE();
	return r;
}

// ---------------------------------------------------------------------------------- robustness

/**
 * Error paths on a real device: an aborted load frees everything, bad inputs are refused and
 * leave the engine usable, an impossible cache shape keeps the old cache, a lost device reports
 * itself and disposes cleanly. Returns check name -> passed (and logs details). Destroys `b`.
 */
export async function validateRobust(
	b: WebGpuGgufBackend,
	model: ModelFamily,
	quant: string,
	log: Log
) {
	const out: Record<string, boolean> = {};
	const ok = (k: string, v: boolean, detail = '') => {
		out[k] = v;
		log(`  ${v ? 'ok  ' : 'FAIL'} ${k}${detail ? ` (${detail})` : ''}`);
	};
	const rejects = async (f: () => Promise<unknown>) => {
		try {
			await f();
			return '';
		} catch (e) {
			return e instanceof Error ? `${e.name}: ${e.message}` : String(e);
		}
	};
	// 1. abort a load half way: AbortError, nothing left allocated, a later load works
	const before = b.gpu.bytes;
	const ac = new AbortController();
	const t = setTimeout(() => ac.abort(), 400);
	const err = await rejects(() => b.loadAR(model, quant, undefined, ac.signal));
	clearTimeout(t);
	ok('aborted load rejects with AbortError', err.startsWith('AbortError'), err);
	ok(
		'aborted load frees what it uploaded',
		b.gpu.bytes === before,
		`${b.gpu.bytes - before} bytes left`
	);
	await b.loadAR(model, quant);
	const { row0, rows } = PHASES.semantic;
	await b.kvConfigure(2, 256);
	b.kvTrim(0, 0);
	const ids = Int32Array.from({ length: 20 }, (_, i) => 1000 + i);
	await b.arForward(0, ids, row0, rows);
	await b.kvCopy(0, 1);
	const ref = await b.arForwardBatch(Int32Array.of(160000), Int32Array.of(1), row0, rows);
	b.kvTrim(1, 20);
	// 2. bad inputs are refused, the engine stays usable and exact
	const bad: [string, () => Promise<unknown>][] = [
		[
			'duplicate sets',
			() => b.arForwardBatch(Int32Array.of(1, 1), Int32Array.of(0, 0), row0, rows)
		],
		['set out of range', () => b.arForwardBatch(Int32Array.of(1), Int32Array.of(5), row0, rows)],
		['negative set', () => b.arForward(-1, ids, row0, rows)],
		[
			'token count != set count',
			() => b.arForwardBatch(Int32Array.of(1, 2), Int32Array.of(0), row0, rows)
		],
		['token outside the vocabulary', () => b.arForward(0, Int32Array.of(999999), row0, rows)],
		['kvCopy out of range', () => b.kvCopy(0, 7)],
		['logit window outside the vocabulary', () => b.arForward(0, ids, 184000, 1000)]
	];
	for (const [k, f] of bad) ok(`refuses ${k}`, (await rejects(f)) !== '');
	ok('kvTrim refuses a negative set', (await rejects(async () => b.kvTrim(-1, 0))) !== '');
	const again = await b.arForwardBatch(Int32Array.of(160000), Int32Array.of(1), row0, rows);
	ok('still exact after refused calls', compare(again, ref).maxAbs === 0);
	// 3. an impossible cache shape is refused and the cache is kept as it was
	b.kvTrim(1, 20);
	const huge = Math.ceil(b.gpu.maxBinding / (8 * 128 * 2)) + 256;
	ok(
		'refuses a cache past the binding limit',
		(await rejects(() => b.kvConfigure(1, huge))) !== ''
	);
	const kept = await b.arForwardBatch(Int32Array.of(160000), Int32Array.of(1), row0, rows);
	ok(
		'cache intact after a refused resize',
		compare(kept, ref).maxAbs === 0 && b.kvLength(0) === 20
	);
	// 4. a lost device reports itself and disposes cleanly
	b.gpu.device.destroy();
	await new Promise((r) => setTimeout(r, 200));
	ok('lost device sets `lost`', b.lost === true);
	ok(
		'calls on a lost device reject',
		(await rejects(() => b.arForward(0, ids, row0, rows))) !== ''
	);
	ok('dispose() on a lost device resolves', (await rejects(() => b.dispose())) === '');
	ok('dispose() twice resolves', (await rejects(() => b.dispose())) === '');
	return out;
}

// ---------------------------------------------------------------------------------- debugging

/** GPU dequant (embedding gather) and matrix kernels against the CPU reference on real tensors. */
export async function debugKernels(
	b: WebGpuGgufBackend,
	model: ModelFamily,
	quant: string,
	log: Log
) {
	const { dequant } = await import('./cpuref');
	const { embedKernel } = await import('./kernels');
	const { p } = await import('./gpu');
	const o = await b.openModel(model, quant);
	await b.loadAR(model, quant);
	const lm = b.lm;
	const gpu = b.gpu;
	const out: Record<string, Metrics> = {};
	// 1. embedding rows
	const ids = [0, 1, 151643, 160000, 184703];
	const t = o.table.tensors.get('model.embed_tokens.weight')!;
	const rowBytes = (t.bytes / t.dims[1]) | 0;
	const idb = lm.buf('dbg.ids', 64);
	gpu.write(idb, 0, Uint32Array.from(ids));
	const hb = lm.buf('dbg.h', ids.length * 2048 * 4);
	const w = lm.ar!.embed;
	for (const part of w.parts)
		gpu.dispatch(
			embedKernel(w.fmt),
			[part.buf, idb, hb],
			p(2048, w.rw, part.row0, part.rows),
			ids.length
		);
	const got = await gpu.readF32(hb, 0, ids.length * 2048);
	for (let i = 0; i < ids.length; i++) {
		const raw = await o.src.read(t.offset + ids[i] * rowBytes, rowBytes);
		out[`embed row ${ids[i]}`] = compare(
			got.subarray(i * 2048, (i + 1) * 2048),
			dequant(t.type, raw)
		);
	}
	// 2. matmul: layer 0 qkv (fused q|k|v) and down, GEMV (M=1,3) and GEMM (M=37)
	const cases: [string, import('./weights').QWeight, string[]][] = [
		['qkv', lm.ar!.layers[0].qkv, ['self_attn.q_proj', 'self_attn.k_proj', 'self_attn.v_proj']],
		['down', lm.ar!.layers[0].down, ['mlp.down_proj']]
	];
	for (const [name, wt, parts] of cases) {
		const K = wt.K;
		const rows: Float32Array[] = [];
		for (const pn of parts) {
			const ti = o.table.tensors.get(`model.layers.0.${pn}.weight`)!;
			const all = dequant(ti.type, await o.src.read(ti.offset, ti.bytes));
			for (let r = 0; r < ti.dims[1]; r++) rows.push(all.subarray(r * K, (r + 1) * K));
		}
		for (const M of [1, 3, 37]) {
			const x = new Float32Array(M * K).map(
				(_, i) => Math.sin(i * 0.013) + 0.1 * Math.cos(i * 0.7)
			);
			const xb = lm.buf('dbg.x', x.byteLength);
			gpu.write(xb, 0, x);
			const yb = lm.buf('dbg.y', M * wt.N * 4);
			lm.mm(wt, xb, 0, K, M, yb, 0, wt.N);
			const y = await gpu.readF32(yb, 0, M * wt.N);
			const ref = new Float32Array(M * wt.N);
			for (let m = 0; m < M; m++)
				for (let n = 0; n < wt.N; n++) {
					let s = 0;
					const r = rows[n];
					for (let k = 0; k < K; k++) s += r[k] * x[m * K + k];
					ref[m * wt.N + n] = s;
				}
			out[`${name} M=${M}`] = compare(y, ref);
		}
	}
	for (const [k, m] of Object.entries(out)) log(`  ${k}: ${fmt(m)}`);
	return out;
}

/**
 * Every weight format through the real loader (GGUF bytes -> GPU repack) and every matmul path
 * (GEMV, small and large GEMM tiles) against the CPU dequantizer, on synthetic tensors: covers
 * Q8_0, F16 and BF16 without their multi-GB files.
 */
export async function validateFormats(b: WebGpuGgufBackend, log: Log) {
	const { parseGGUF, GGML } = await import('./gguf');
	const { dequant } = await import('./cpuref');
	const { WeightLoader } = await import('./weights');
	let seed = 7;
	const rnd = () => {
		seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
		return seed / 2 ** 32;
	};
	const f16bits = (x: number) => {
		const f = new Float32Array([x]);
		const u = new Uint32Array(f.buffer)[0];
		const s = (u >>> 16) & 0x8000;
		const e = ((u >>> 23) & 255) - 127 + 15;
		if (e <= 0) return s;
		return s | (e << 10) | ((u >>> 13) & 1023);
	};
	const cases: { name: string; type: number; K: number; N: number }[] = [
		{ name: 'q8', type: GGML.Q8_0, K: 2048, N: 200 },
		{ name: 'q6k', type: GGML.Q6_K, K: 2048, N: 200 },
		{ name: 'f16', type: GGML.F16, K: 64, N: 160 },
		{ name: 'bf16', type: GGML.BF16, K: 64, N: 160 },
		{ name: 'f32', type: GGML.F32, K: 256, N: 96 }
	];
	// tensor bytes
	const datas = cases.map((c) => {
		const n = c.K * c.N;
		if (c.type === GGML.Q8_0) {
			const out = new Uint8Array((n / 32) * 34);
			const dv = new DataView(out.buffer);
			for (let i = 0; i < n / 32; i++) {
				dv.setUint16(i * 34, f16bits(0.001 + 0.01 * rnd()), true);
				for (let k = 0; k < 32; k++) out[i * 34 + 2 + k] = (rnd() * 256) | 0;
			}
			return out;
		}
		if (c.type === GGML.Q6_K) {
			const out = new Uint8Array((n / 256) * 210);
			for (let i = 0; i < out.length; i++) out[i] = (rnd() * 256) | 0;
			const dv = new DataView(out.buffer);
			for (let i = 0; i < n / 256; i++)
				dv.setUint16(i * 210 + 208, f16bits(0.0005 + 0.001 * rnd()), true);
			return out;
		}
		if (c.type === GGML.F32) {
			const f = new Float32Array(n).map(() => rnd() - 0.5);
			return new Uint8Array(f.buffer);
		}
		const u = new Uint16Array(n);
		for (let i = 0; i < n; i++) {
			const x = (rnd() - 0.5) * 2;
			u[i] =
				c.type === GGML.F16 ? f16bits(x) : new Uint32Array(new Float32Array([x]).buffer)[0] >>> 16;
		}
		return new Uint8Array(u.buffer);
	});
	// a GGUF v3 file in memory
	const bytes: number[] = [];
	const u8 = (v: number) => bytes.push(v & 255);
	const u32 = (v: number) => [0, 8, 16, 24].forEach((s) => u8(v >>> s));
	const u64 = (v: number) => (u32(v >>> 0), u32(Math.floor(v / 2 ** 32)));
	const str = (s: string) => {
		const e = new TextEncoder().encode(s);
		u64(e.length);
		e.forEach(u8);
	};
	u32(0x46554747);
	u32(3);
	u64(cases.length);
	u64(0);
	let off = 0;
	cases.forEach((c, i) => {
		str(c.name);
		u32(2);
		u64(c.K);
		u64(c.N);
		u32(c.type);
		u64(off);
		off += Math.ceil(datas[i].length / 32) * 32;
	});
	while (bytes.length % 32) u8(0);
	const file = new Uint8Array(bytes.length + off);
	file.set(bytes);
	let o = bytes.length;
	datas.forEach((d) => {
		file.set(d, o);
		o += Math.ceil(d.length / 32) * 32;
	});
	const src = { size: file.length, read: async (a: number, n: number) => file.slice(a, a + n) };
	const gg = await parseGGUF(src);
	const ld = new WeightLoader(b.gpu, src, gg);
	const out: Record<string, Metrics> = {};
	for (let ci = 0; ci < cases.length; ci++) {
		const c = cases[ci];
		const w = await ld.matrix([c.name], c.name);
		const ref = dequant(c.type, datas[ci]);
		for (const M of [1, 3, 37, 300]) {
			const x = new Float32Array(M * c.K).map(() => rnd() - 0.5);
			const xb = b.lm.buf('fmt.x', x.byteLength);
			b.gpu.write(xb, 0, x);
			const yb = b.lm.buf('fmt.y', M * c.N * 4);
			b.lm.mm(w, xb, 0, c.K, M, yb, 0, c.N);
			const y = await b.gpu.readF32(yb, 0, M * c.N);
			const r = new Float32Array(M * c.N);
			for (let m = 0; m < M; m++)
				for (let n = 0; n < c.N; n++) {
					let s = 0;
					for (let k = 0; k < c.K; k++) s += ref[n * c.K + k] * x[m * c.K + k];
					r[m * c.N + n] = s;
				}
			out[`${c.name} K=${c.K} N=${c.N} M=${M}`] = compare(y, r);
		}
		const { freeWeight } = await import('./weights');
		freeWeight(b.gpu, w);
		// Split path: the same matrix in parts of ~1/3 of its rows, and a row window that
		// crosses the part boundaries (the LM head's phase windows on small-limit GPUs)
		if (c.K === 2048) {
			b.gpu.bindingLimit = Math.ceil((c.N / 3) * w.rw * 4);
			const ws = await ld.matrix([c.name], c.name + '.split');
			b.gpu.bindingLimit = null;
			const r0 = 31;
			const rows = c.N - 50;
			for (const M of [1, 3, 300]) {
				const x = new Float32Array(M * c.K).map(() => rnd() - 0.5);
				const xb = b.lm.buf('fmt.x', x.byteLength);
				b.gpu.write(xb, 0, x);
				const yb = b.lm.buf('fmt.y', M * rows * 4);
				b.lm.mm(ws, xb, 0, c.K, M, yb, 0, rows, { r0, rows });
				const y = await b.gpu.readF32(yb, 0, M * rows);
				const r = new Float32Array(M * rows);
				for (let m = 0; m < M; m++)
					for (let n = 0; n < rows; n++) {
						let s = 0;
						for (let k = 0; k < c.K; k++) s += ref[(r0 + n) * c.K + k] * x[m * c.K + k];
						r[m * rows + n] = s;
					}
				out[`${c.name} split in ${ws.parts.length} parts, rows [${r0}, ${r0 + rows}) M=${M}`] =
					compare(y, r);
			}
			freeWeight(b.gpu, ws);
		}
	}
	ld.dispose();
	for (const [k, m] of Object.entries(out)) log(`  ${k}: ${fmt(m)}`);
	return out;
}

/** GFLOPS of the matrix kernels on synthetic weights (no model needed). */
export async function benchGemm(
	b: WebGpuGgufBackend,
	log: Log,
	shapes = [
		[1024, 2048, 4096],
		[16, 2048, 4096],
		[1, 2048, 12288],
		[3, 2048, 12288]
	],
	tiles?: import('./kernels').GemmShape[]
) {
	if (tiles) {
		const out: Record<string, number> = {};
		const saved = [b.lm.gemmShape, b.lm.fastShape] as const;
		try {
			for (const t of tiles) {
				// the exact GEMM's tile, and fast mode's (whichever mode runs)
				b.lm.gemmShape = t;
				b.lm.fastShape = t;
				log(`tile ${JSON.stringify(t)}`);
				Object.assign(out, await benchGemm(b, log, [[1024, 2048, 4096]]));
			}
		} finally {
			[b.lm.gemmShape, b.lm.fastShape] = saved;
		}
		return out;
	}
	const { rowWords } = await import('./kernels');
	const gpu = b.gpu;
	const lm = b.lm;
	const out: Record<string, number> = {};
	for (const fmt of ['q6k', 'q8', 'f32'] as const) {
		for (const [M, K, N] of shapes) {
			const rw = rowWords(fmt, K);
			const wb = gpu.buffer(N * rw * 4, 'bench.w');
			// plausible bits: small scales, random quants
			const words = new Uint32Array(N * rw);
			for (let i = 0; i < words.length; i++) words[i] = (Math.random() * 2 ** 32) >>> 0;
			if (fmt === 'q6k') for (let i = 52; i < words.length; i += 53) words[i] = 0x3a800000; // d = 2^-10
			if (fmt === 'q8')
				for (let r = 0; r < N; r++) for (let i = K / 4; i < rw; i++) words[r * rw + i] = 0x14001400; // two f16 2^-10
			if (fmt === 'f32')
				for (let i = 0; i < words.length; i++) words[i] = 0x3c000000 + (words[i] & 0xffff);
			gpu.write(wb, 0, words);
			const w = { fmt, K, N, rw, parts: [{ buf: wb, row0: 0, rows: N }] };
			const x = lm.buf('bench.x', M * K * 4);
			const y = lm.buf('bench.y', M * N * 4);
			lm.mm(w, x, 0, K, M, y, 0, N);
			await gpu.sync();
			// minimum over trials: the GPU is shared with the desktop and other jobs
			const reps = M >= 256 ? 4 : 40;
			let ms = Infinity;
			for (let trial = 0; trial < 5; trial++) {
				const t0 = performance.now();
				for (let r = 0; r < reps; r++) lm.mm(w, x, 0, K, M, y, 0, N);
				await gpu.sync();
				ms = Math.min(ms, (performance.now() - t0) / reps);
			}
			const gflops = (2 * M * K * N) / ms / 1e6;
			const gbs = (N * rw * 4) / ms / 1e6;
			out[`${fmt} M=${M} K=${K} N=${N}`] = +ms.toFixed(3);
			log(
				`  ${fmt} M=${M} K=${K} N=${N}: ${ms.toFixed(3)} ms, ${gflops.toFixed(0)} GFLOPS, weights ${gbs.toFixed(0)} GB/s`
			);
			gpu.free(wb);
		}
	}
	return out;
}

export async function profileOnce(b: WebGpuGgufBackend, f: () => Promise<unknown>) {
	b.gpu.setProfiling(true);
	await f();
	const res = await b.gpu.profileResults();
	b.gpu.setProfiling(false);
	return res
		? Object.fromEntries(
				[...res.entries()].sort((a, c) => c[1] - a[1]).map(([k, v]) => [k, +v.toFixed(2)])
			)
		: null;
}

// ------------------------------------------------------------------------ bit-identity outputs

/** Deterministic test values in [-2, 2) (an LCG; no Math.random). */
function testValues(n: number, seed: number): Float32Array {
	const out = new Float32Array(n);
	let s = seed >>> 0;
	for (let i = 0; i < n; i++) {
		s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
		out[i] = (s / 2 ** 32) * 4 - 2;
	}
	return out;
}

/**
 * Sampler draws on full-vocabulary logits: both phases, temperatures 0 to 1.5, top-k 1 to 400,
 * top-p, repetition penalties over a history of the phase's best ids, the end-token floor.
 * Each case records the number of candidates and the drawn id.
 */
export function samplerDraws(logits: Float32Array[]): Int32Array {
	const out: number[] = [];
	for (const full of logits)
		for (const phase of ['abc', 'semantic'] as Phase[]) {
			const ph = PHASES[phase];
			const lg = full.subarray(ph.row0);
			// a history of the phase's 12 best ids, each repeated 1 to 3 times
			const best = Array.from({ length: ph.hi - ph.lo }, (_, i) => i)
				.sort((a, c) => lg[c + ph.lo - ph.row0] - lg[a + ph.lo - ph.row0] || a - c)
				.slice(0, 12)
				.map((i) => i + ph.lo);
			const history = best.flatMap((id, i) => Array<number>((i % 3) + 1).fill(id));
			let n = 0;
			for (const temperature of [0, 0.7, 1, 1.5])
				for (const topK of [1, 7, 50, 400])
					for (const topP of [0.3, 0.93, 1])
						for (const [repetitionPenalty, penaltyWindow] of [
							[1, 30],
							[1.1, 30],
							[1.4, 5]
						]) {
							const s: SamplingParams = {
								temperature,
								topP,
								topK,
								repetitionPenalty,
								penaltyWindow,
								minTokens: n % 2 ? 0 : 1000,
								maxTokens: 3000
							};
							const step = 7 + (n % 5);
							const c = distribution(lg, s, history, step, phase);
							out.push(c.length, draw(c, 42 + n, step));
							n++;
						}
		}
	return Int32Array.from(out);
}

/** Rows [r0, r1) of a KV set: K then V of every layer and kv head (f16 pairs, as i32). */
async function kvRows(b: WebGpuGgufBackend, set: number, r0: number, r1: number) {
	const kv = b.lm.kv;
	const n = r1 - r0;
	const out = new Int32Array(2 * kv.layers * 8 * n * 64);
	let o = 0;
	for (const bufs of [kv.k, kv.v])
		for (const buf of bufs)
			for (let h = 0; h < 8; h++) {
				const off = (kv.base(set) + h * kv.rows + r0) * 256;
				out.set(new Int32Array(await b.gpu.read(buf, off, n * 256)), o);
				o += n * 64;
			}
	return out;
}

/**
 * A forward whose logits nobody reads (pipeline.ts runStage's sealing steps): rows = 0 where the
 * engine takes it (backend.ts), else the phase's window, as runStage asked before it could.
 */
async function sealing(
	b: WebGpuGgufBackend,
	tokens: Int32Array,
	sets: Int32Array,
	row0: number,
	rows: number,
	log: Log
) {
	try {
		await b.arForwardBatch(tokens, sets, row0, 0);
		log('  sealing forward: rows = 0');
	} catch (e) {
		if (!/outside the vocabulary/.test(String(e))) throw e;
		await b.arForwardBatch(tokens, sets, row0, rows);
		log(`  sealing forward: rows = ${rows} (rows = 0 not taken)`);
	}
}

const argmaxRow = (a: Float32Array, o: number, n: number) => {
	let best = 0;
	for (let i = 1; i < n; i++) if (a[o + i] > a[o + best]) best = i;
	return best;
};

/**
 * AR paths beyond the reference prefills (into `out`): prefills that start at odd positions
 * (the causal diagonal mid-tile, a 2,100-token prefill across the 2,048-token chunk, 97-, 5- and
 * 1-token continuations), then a greedy decode run over 1-3 streams that crosses a
 * decode-attention chunk-count change, a kvConfigure (grow) in between, both LM-head windows,
 * sealing forwards (rows = 0) and a kvConfigure that drops a set.
 */
async function arExtras(
	b: WebGpuGgufBackend,
	seqs: Int32Array[],
	V: number,
	out: Record<string, Float32Array | Int32Array>,
	log: Log
) {
	const [s1, s2, s3] = [seqs[1], seqs[2], seqs[3]];
	const mus = PHASES.semantic;
	const abc = PHASES.abc;
	await b.kvConfigure(3, 2304);
	for (let i = 0; i < 3; i++) b.kvTrim(i, 0);
	out['pf-odd-0+37'] = await b.arForward(0, s3.subarray(0, 37), 0, V);
	out['pf-odd-37+2100'] = await b.arForward(0, s3.subarray(37, 2137), mus.row0, mus.rows);
	out['pf-odd-0+203'] = await b.arForward(1, s2.subarray(0, 203), 0, V);
	out['pf-odd-203+97'] = await b.arForward(1, s2.subarray(203, 300), abc.row0, abc.rows);
	out['pf-odd-300+5'] = await b.arForward(1, s2.subarray(300, 305), 0, V);
	out['pf-odd-305+1'] = await b.arForward(1, s2.subarray(305, 306), 0, V);
	out['pf-odd-0+9'] = await b.arForward(2, s1.subarray(0, 9), 0, V);
	out['pf-odd-then-decode'] = await b.arForwardBatch(
		Int32Array.of(s3[2137], s2[306], s1[9]),
		Int32Array.of(0, 1, 2),
		0,
		V
	);
	// greedy decode run: prefixes of 250 / 123 / 77 tokens, so the 3-stream steps cross from 2 to
	// 3 decode-attention chunks (128 rows each) at step 6
	await b.kvConfigure(3, 768);
	const src = [s3.subarray(0, 250), s2.subarray(0, 123), s3.subarray(600, 677)];
	for (let i = 0; i < 3; i++) {
		b.kvTrim(i, 0);
		await b.arForward(i, src[i], mus.row0, mus.rows);
	}
	const logs: Float32Array[] = [];
	const toks: number[] = [];
	const last = Int32Array.of(s3[250], s2[123], s3[677]);
	const step = async (sets: number[], w: { row0: number; rows: number }) => {
		const ss = Int32Array.from(sets);
		const t = Int32Array.from(sets, (s) => last[s]);
		const l = await b.arForwardBatch(t, ss, w.row0, w.rows);
		logs.push(l);
		sets.forEach((s, i) => {
			last[s] = w.row0 + argmaxRow(l, i * w.rows, w.rows);
			toks.push(last[s]);
		});
	};
	for (let k = 0; k < 10; k++) await step([0, 1, 2], mus);
	await b.kvConfigure(3, 1024); // grow: new buffers, every set's rows copied
	for (let k = 0; k < 5; k++) await step([0, 1, 2], mus);
	for (let k = 0; k < 3; k++) await step([1], mus);
	for (let k = 0; k < 2; k++) await step([0, 1, 2], abc);
	// sealing: the last drawn token, then the end token, logits unread; then a step that reads them
	const sets3 = Int32Array.of(0, 1, 2);
	await sealing(b, Int32Array.from(last), sets3, mus.row0, mus.rows, log);
	await sealing(b, Int32Array.of(mus.end, mus.end, mus.end), sets3, mus.row0, mus.rows, log);
	await step([0, 1, 2], mus);
	await b.kvConfigure(2, 1024); // drop set 2
	for (let k = 0; k < 3; k++) await step([0, 1], mus);
	let n = 0;
	for (const l of logs) n += l.length;
	const all = new Float32Array(n);
	n = 0;
	for (const l of logs) {
		all.set(l, n);
		n += l.length;
	}
	out['decode-run-logits'] = all;
	out['decode-run-tokens'] = Int32Array.from(toks);
	log(`  AR extras: odd-position prefills, a ${logs.length}-step decode run`);
}

/**
 * The engine's outputs on fixed inputs, to compare with exact equality across changes that must
 * keep every bit (tools/webgpu-gguf/run-validate.mjs --run outputs --save-outputs DIR, then
 * --compare-outputs DIR): prefill logits (one prefill past the 2048-token chunk), a 3-stream and
 * single-stream decode step (sets of 15 to 2,303 rows: 1 to 19 decode-attention chunks), both
 * LM-head windows, arExtras (odd-position prefills, a decode run), NAR velocities at T spanning
 * one to three row chunks (one with a tail of under 8 rows), the end-token forward to all three
 * streams or to the conditional one only (its KV row and the NAR on it), both decoders on the RS
 * latents (several tile seams) and on 2,600 frames (an interior tile), and sampler draws on the
 * logits. `vaeCore` forces the decoder's tile core (frames); decoders `none` skips them. A
 * binding limit set on the GPU beforehand (run-validate.mjs --bindingLimit) shrinks the tiles.
 * `quant` picks the weights; the inputs are the reference's of that quant, or of the model's
 * first quant when it has none (Q8_0). `sections` limits the run to some of ar, nar, vae.
 */
export async function captureOutputs(
	b: WebGpuGgufBackend,
	ref: string,
	model: ModelFamily,
	quant: string,
	decoders: DecoderId[],
	log: Log,
	vaeCore = 0,
	sections = ['ar', 'nar', 'vae']
): Promise<Record<string, Float32Array | Int32Array>> {
	const man = await manifest(ref);
	const out: Record<string, Float32Array | Int32Array> = {};
	const c =
		man.lm.find((e) => e.model === model && e.quant === quant) ??
		man.lm.find((e) => e.model === model);
	const nar = (big: boolean) =>
		man.nar.find((e) => e.model === model && e.quant === c?.quant && e.T > 1000 === big);
	const nc = nar(true);
	const ns = nar(false);
	if (!c || !nc || !ns) throw new Error(`No LM / NAR reference for ${model}`);
	if (c.quant !== quant) log(`  inputs of the ${c.quant} reference, ${quant} weights`);
	const { row0, rows } = PHASES.semantic;
	if (sections.includes('ar')) {
		await b.loadAR(model, quant);
		const seqs: Int32Array[] = [];
		for (let i = 0; i < c.seqs; i++) seqs.push(await i32(ref, `${c.name}_ids_${i}.i32`));
		const longest = Math.max(...seqs.map((x) => x.length));
		await b.kvConfigure(c.seqs, Math.ceil((longest + 8) / 256) * 256);
		const V = c.vocab;
		const logits: Float32Array[] = [];
		for (let i = 0; i < c.seqs; i++) {
			b.kvTrim(i, 0);
			const ids = seqs[i].subarray(0, seqs[i].length - 1);
			logits.push((out[`prefill-${i}-${ids.length}tok`] = await b.arForward(i, ids, 0, V)));
		}
		const last = Int32Array.from(seqs, (s) => s[s.length - 1]);
		const n3 = Math.min(3, c.seqs);
		const sets3 = Int32Array.from({ length: n3 }, (_, i) => i);
		const three = await b.arForwardBatch(last.subarray(0, n3), sets3, 0, V);
		for (let i = 0; i < n3; i++)
			logits.push((out[`decode-3streams-${i}`] = three.slice(i * V, (i + 1) * V)));
		const s1 = c.seqs - 1;
		logits.push(
			(out['decode-1stream'] = await b.arForwardBatch(last.subarray(s1), Int32Array.of(s1), 0, V))
		);
		// both LM-head windows: the music tokens' (semantic) and the score's (abc)
		const tok = Int32Array.of(160001);
		out['decode-1stream-window-music'] = await b.arForwardBatch(tok, Int32Array.of(0), row0, rows);
		const abc = PHASES.abc;
		out['decode-1stream-window-score'] = await b.arForwardBatch(
			Int32Array.of(1000),
			Int32Array.of(1),
			abc.row0,
			abc.rows
		);
		out['sampler-draws'] = samplerDraws(logits);
		log(`  AR outputs: ${Object.keys(out).join(', ')}`);
		await arExtras(b, seqs, V, out, log);
	}
	if (sections.includes('nar')) {
		// NAR: the reference prefix (set 0), then velocities at T over 1 (with a short tail), 2 and 3
		// row chunks; sets 1-4: the end-token forward to three streams or to the conditional only
		const ids = await i32(ref, `${nc.name}_ids.i32`);
		const sids = await i32(ref, `${ns.name}_ids.i32`);
		const o1 = await i32(ref, `${c.name}_ids_1.i32`);
		const o2 = await i32(ref, `${c.name}_ids_2.i32`);
		await b.loadAR(model, quant);
		await b.kvConfigure(5, Math.ceil(ids.length / 256) * 256);
		b.kvTrim(0, 0);
		out[`prefill-window-music-${ids.length}tok`] = await b.arForward(0, ids, row0, rows);
		// the music stage's end: set 1 = the small NAR prefix but its last two ids, sets 2 and 3
		// other streams; one 3-stream step, then the end token (the prefix's last id) as runStage
		// feeds it: A to all three streams, B to the conditional one only
		const L = sids.length;
		const pre = [sids.subarray(0, L - 2), o1.subarray(0, 8), o2.subarray(0, 300)];
		for (let i = 0; i < 3; i++) {
			b.kvTrim(i + 1, 0);
			await b.arForward(i + 1, pre[i], row0, rows);
		}
		const sets = Int32Array.of(1, 2, 3);
		await sealing(b, Int32Array.of(sids[L - 2], o1[8], o2[300]), sets, row0, rows, log);
		await b.kvCopy(1, 4);
		const end = sids[L - 1];
		await sealing(b, Int32Array.of(end, end, end), sets, row0, rows, log); // A
		await b.kvCopy(1, 2); // keep A's conditional set
		await b.kvCopy(4, 1);
		await sealing(b, Int32Array.of(end), Int32Array.of(1), row0, rows, log); // B
		if (b.kvLength(1) !== L || b.kvLength(2) !== L) throw new Error('end-token sets: lengths');
		out['endtok-all-kvrow'] = await kvRows(b, 2, L - 1, L);
		out['endtok-cond-kvrow'] = await kvRows(b, 1, L - 1, L);
		await b.unloadAR();
		await b.loadNAR(model, quant);
		const xref = await f32(ref, `${nc.name}_x.f32`);
		for (const [T, t] of [
			[50, 0.7],
			[nc.T, nc.t],
			[1025, 0.5],
			[2500, 0.2]
		]) {
			const x = T === nc.T ? xref : testValues(T * 64, T);
			out[`nar-T${T}`] = await b.narVelocity(x, T, ids.length, 0, t);
		}
		const xs = testValues(ns.T * 64, 7);
		out['endtok-all-nar'] = await b.narVelocity(xs, ns.T, L, 2, ns.t);
		out['endtok-cond-nar'] = await b.narVelocity(xs, ns.T, L, 1, ns.t);
		await b.unloadNAR();
		await b.kvFree();
		log(`  NAR outputs at T = 50, ${nc.T}, 1025, 2500; the end-token sets at T = ${ns.T}`);
	}
	if (sections.includes('vae')) {
		// both decoders on the RS latents (every tile seam of the default or forced tile core), and
		// on 2,600 frames (the RS latents, then their first 1,000 frames again): an interior tile
		const rs = man.rs[0];
		const lat = await f32(ref, 'rs_lat.f32');
		const T2 = 2600;
		const lat2 = new Float32Array(T2 * 64);
		lat2.set(lat.subarray(0, rs.T * 64));
		lat2.set(lat.subarray(0, (T2 - rs.T) * 64), rs.T * 64);
		for (const d of decoders.filter((x) => (x as string) !== 'none')) {
			await b.loadVAE(d);
			const runner = (b as unknown as { vae: { core: number } }).vae;
			if (vaeCore) runner.core = vaeCore;
			out[`vae-${d}`] = await b.vaeDecode(lat, rs.T);
			out[`vae-long-${d}`] = await b.vaeDecode(lat2, T2);
			// a short song: one tile when its whole uncropped window fits the binding limit, else tiles
			out[`vae-short-${d}`] = await b.vaeDecode(lat.subarray(0, 350 * 64), 350);
			// the two activation buffers after both decodes (the largest tile: core + 2 halos)
			const r = runner as unknown as {
				cap: number;
				w: { halo: number };
				maxActivation(T: number): number;
			};
			const full = r.maxActivation(Math.min(T2, b.vaeCore + 2 * r.w.halo));
			log(
				`  ${d}: ${rs.T} and ${T2} frames in tiles of ${b.vaeCore}; activations 2 x ${((r.cap * 4) / 2 ** 20).toFixed(1)} MiB (uncropped 2 x ${((full * 4) / 2 ** 20).toFixed(1)} MiB)`
			);
			await b.unloadVAE();
		}
	}
	return out;
}

/**
 * The large and the small GEMM tile on the same rows of the sound tower's layer-0 weights: the
 * per-output arithmetic is the same, so the bits must be (rows chunked differently move a GEMM
 * between the tiles). Returns the differing outputs per weight.
 */
export async function tileParity(
	b: WebGpuGgufBackend,
	model: ModelFamily,
	quant: string,
	log: Log
): Promise<Record<string, { n: number; differing: number }>> {
	const { GEMM_FAST, GEMM_SHAPE, GEMM_SMALL } = await import('./kernels');
	await b.loadNAR(model, quant);
	const lm = b.lm;
	const ly = lm.nar!.layers[0];
	const out: Record<string, { n: number; differing: number }> = {};
	const saved = lm.gemmShape;
	const savedFast = lm.fastShape;
	const M = 2047; // a partial last row tile in both shapes; every grid takes the large tile
	try {
		for (const [name, w] of [
			['qkv', ly.qkv],
			['gateUp', ly.gateUp],
			['down', ly.down],
			['o', ly.o]
		] as const) {
			const x = b.gpu.buffer(M * w.K * 4, 'tiles.x');
			const y = b.gpu.buffer(M * w.N * 4, 'tiles.y');
			try {
				b.gpu.write(x, 0, testValues(M * w.K, w.K));
				const got: Uint32Array[] = [];
				// fast mode: its own large tile against the small one (both FMA, k in order), when its
				// GEMM is in use (a self-test failure or no self-test leaves the exact tiles)
				const fastGemm = lm.fastFor('gemm');
				for (const sh of fastGemm ? [GEMM_FAST, GEMM_SMALL] : [GEMM_SHAPE, GEMM_SMALL]) {
					if (fastGemm) lm.fastShape = sh;
					else lm.gemmShape = sh;
					lm.mm(w, x, 0, w.K, M, y, 0, w.N);
					got.push(new Uint32Array((await b.gpu.readF32(y, 0, M * w.N)).buffer));
				}
				let differing = 0;
				for (let i = 0; i < got[0].length; i++) if (got[0][i] !== got[1][i]) differing++;
				out[`${name} ${w.fmt} [${M} x ${w.K}] x [${w.N}]`] = { n: got[0].length, differing };
			} finally {
				b.gpu.free(x);
				b.gpu.free(y);
			}
		}
	} finally {
		lm.gemmShape = saved;
		lm.fastShape = savedFast;
		await b.unloadNAR();
	}
	for (const [k, v] of Object.entries(out)) log(`  ${k}: ${v.differing} of ${v.n} outputs differ`);
	return out;
}

/** Base64 of a typed array's bytes, for window.__wg (the page's results are JSON). */
export function toBase64(a: Float32Array | Int32Array): string {
	const u8 = new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
	let bin = '';
	for (let i = 0; i < u8.length; i += 0x8000)
		bin += String.fromCharCode(...u8.subarray(i, i + 0x8000));
	return btoa(bin);
}

/**
 * Fast mode's attention kernels on random inputs, against an f64 reference and against the exact
 * kernels: flash (ATTN_FLASH_SG64 vs ATTN_FLASH_F16_64) over partial query and key tiles,
 * unmasked over both key sources and causal from the cache; decode (ATTN_DECODE_SG vs
 * ATTN_DECODE, then ATTN_COMBINE) for three queries over 1 to 35 chunks. Needs shader-f16 and
 * subgroups (fast mode's kernels are skipped, with a log line, without them).
 */
export async function validateAttention(b: WebGpuGgufBackend, log: Log) {
	const k = await import('./kernels');
	const { p } = await import('./gpu');
	const gpu = b.gpu;
	const out: Record<string, Metrics> = {};
	let seed = 12345;
	const rnd = () => {
		seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
		return seed / 2 ** 32 - 0.5;
	};
	const f16bits = (x: number) => {
		const s = x < 0 ? 0x8000 : 0;
		x = Math.abs(x);
		let e = Math.floor(Math.log2(x));
		if (!(x > 0) || e < -14) return s;
		let m = Math.round((x / 2 ** e - 1) * 1024);
		if (m === 1024) {
			m = 0;
			e++;
		}
		return s | ((e + 15) << 10) | m;
	};
	const f16val = (h: number) => {
		const e = (h >> 10) & 31;
		const v = e === 0 ? (h & 1023) * 2 ** -24 : (1 + (h & 1023) / 1024) * 2 ** (e - 15);
		return h & 0x8000 ? -v : v;
	};
	/** [heads][rows][128] f16 values with a few keys aligned to the queries (sharp rows). */
	const kvData = (heads: number, rows: number, spread: number) => {
		const v = new Float64Array(heads * rows * 128);
		const words = new Uint32Array(heads * rows * 64);
		for (let i = 0; i < v.length; i += 2) {
			const a = f16bits(rnd() * spread);
			const c = f16bits(rnd() * spread);
			v[i] = f16val(a);
			v[i + 1] = f16val(c);
			words[i / 2] = a | (c << 16);
		}
		return { v, words };
	};
	const upload = (data: Uint32Array | Float32Array, name: string) => {
		const buf = gpu.buffer(Math.max(256, data.byteLength), name);
		gpu.write(buf, 0, data);
		return buf;
	};
	const scale = 1 / Math.sqrt(128);
	/** softmax(q K^T * scale) V over the allowed keys, in f64. */
	const attend = (
		q: Float32Array,
		qo: number,
		keys: number[],
		K: (j: number, d: number) => number,
		Vv: (j: number, d: number) => number,
		y: Float64Array,
		yo: number
	) => {
		const s = keys.map((j) => {
			let a = 0;
			for (let d = 0; d < 128; d++) a += q[qo + d] * K(j, d);
			return a * scale;
		});
		const m = Math.max(...s);
		const e = s.map((x) => Math.exp(x - m));
		const l = e.reduce((a, c) => a + c, 0);
		for (let d = 0; d < 128; d++) {
			let o = 0;
			keys.forEach((j, n) => (o += e[n] * Vv(j, d)));
			y[yo + d] = o / l;
		}
	};
	// what fast mode would use on this device, whatever the current setting
	const fastOn = b.lm.fast;
	b.lm.fast = true;
	const canSg64 = b.lm.fastPaths().flash === 'sg64';
	const canDecode = b.lm.fastPaths().decodeAttention === 'subgroups';
	b.lm.fast = fastOn;
	const bufs: GPUBuffer[] = [];
	try {
		// ---- flash: [name, S, nA, nB, causal0 (or -1 for unmasked), spread]
		const flashCases: [string, number, number, number, number, number][] = [
			['nar-like S=77 nA=50 nB=77', 77, 50, 77, -1, 4],
			['nar-like S=300 nA=333 nB=300 sharp', 300, 333, 300, -1, 9],
			['prefill S=200 p0=77', 200, 277, 0, 77, 4],
			['prefill S=130 p0=0 sharp', 130, 130, 0, 0, 9]
		];
		if (!gpu.info.f16) log('  flash: no shader-f16, skipped');
		for (const [name, S, nA, nB, causal0, spread] of gpu.info.f16 ? flashCases : []) {
			const q = new Float32Array(S * 16 * 128).map(() => rnd() * spread);
			const A = kvData(8, nA, spread);
			const AV = kvData(8, nA, 2);
			const B = kvData(8, Math.max(1, nB), spread);
			const BV = kvData(8, Math.max(1, nB), 2);
			const qb = upload(q, 'attn.q');
			const kc = upload(A.words, 'attn.kc');
			const vc = upload(AV.words, 'attn.vc');
			const kb = upload(B.words, 'attn.kb');
			const vb = upload(BV.words, 'attn.vb');
			const yb = gpu.buffer(S * 2048 * 4, 'attn.y');
			bufs.push(qb, kc, vc, kb, vb, yb);
			const ref = new Float64Array(S * 2048);
			for (let pos = 0; pos < S; pos++)
				for (let qh = 0; qh < 16; qh++) {
					const h = qh >> 1;
					const keys: number[] = [];
					for (let j = 0; j < nA + nB; j++) if (causal0 < 0 || j <= causal0 + pos) keys.push(j);
					const K = (j: number, d: number) =>
						j < nA ? A.v[(h * nA + j) * 128 + d] : B.v[(h * nB + j - nA) * 128 + d];
					const V = (j: number, d: number) =>
						j < nA ? AV.v[(h * nA + j) * 128 + d] : BV.v[(h * nB + j - nA) * 128 + d];
					attend(q, (pos * 16 + qh) * 128, keys, K, V, ref, (pos * 16 + qh) * 128);
				}
			const params = p(
				S,
				nA,
				nB,
				0,
				nA,
				Math.max(1, nB),
				causal0 < 0 ? 0xffffffff : causal0,
				0,
				0,
				['f', scale],
				0,
				0
			);
			const run = async (code: string, positions = 32) => {
				gpu.dispatch(
					code,
					[qb, kc, vc, kb, vb, yb],
					params,
					[Math.ceil(S / positions), 8],
					'attn_test'
				);
				return gpu.readF32(yb, 0, S * 2048);
			};
			// the exact f16 kernel this device runs (f16x64 needs 32,000 bytes of workgroup memory)
			const x64 = gpu.wgMem >= k.WG_BYTES.flashF16x64;
			const exact = await run(x64 ? k.ATTN_FLASH_F16_64 : k.ATTN_FLASH_F16, x64 ? 32 : 16);
			out[`flash ${x64 ? 'f16x64' : 'f16x32'} vs f64: ${name}`] = compare(exact, ref);
			if (canSg64) {
				const fast = await run(k.ATTN_FLASH_SG64);
				out[`flash sg64 vs f64: ${name}`] = compare(fast, ref);
				out[`flash sg64 vs f16x64: ${name}`] = compare(fast, exact);
			}
		}
		if (!canSg64) log('  flash sg64: not available on this device, skipped');
		// ---- decode: three queries of their own sets, lengths per case
		const decodeCases: [string, number[]][] = [
			['lengths 1 / 128 / 129', [1, 128, 129]],
			['lengths 1000 / 4417 / 2500', [1000, 4417, 2500]]
		];
		for (const [name, lens] of decodeCases) {
			const S = lens.length;
			const rows = Math.ceil(Math.max(...lens) / 256) * 256;
			const q = new Float32Array(S * 2048).map(() => rnd() * 4);
			const K = kvData(S * 8, rows, 4);
			const V = kvData(S * 8, rows, 2);
			const info = new Uint32Array(2 * S);
			lens.forEach((len, i) => {
				info[2 * i] = i * 8 * rows;
				info[2 * i + 1] = len - 1;
			});
			const nchunks = Math.ceil(Math.max(...lens) / k.DECODE_CHUNK);
			const qb = upload(q, 'dec.q');
			const kc = upload(K.words, 'dec.k');
			const vc = upload(V.words, 'dec.v');
			const ib = upload(info, 'dec.info');
			const part = gpu.buffer(S * 16 * nchunks * 130 * 4, 'dec.part');
			const yb = gpu.buffer(S * 2048 * 4, 'dec.y');
			bufs.push(qb, kc, vc, ib, part, yb);
			const ref = new Float64Array(S * 2048);
			for (let i = 0; i < S; i++)
				for (let qh = 0; qh < 16; qh++) {
					const h = qh >> 1;
					const keys = Array.from({ length: lens[i] }, (_, j) => j);
					const o = (j: number, d: number) => ((i * 8 + h) * rows + j) * 128 + d;
					attend(
						q,
						(i * 16 + qh) * 128,
						keys,
						(j, d) => K.v[o(j, d)],
						(j, d) => V.v[o(j, d)],
						ref,
						(i * 16 + qh) * 128
					);
				}
			const run = async (code: string) => {
				gpu.dispatch(
					code,
					[qb, kc, vc, ib, part],
					p(k.DECODE_CHUNK, nchunks, rows, ['f', scale]),
					[nchunks, 8, S],
					'dec_test'
				);
				gpu.dispatch(k.ATTN_COMBINE, [part, yb], p(nchunks, 0, 0, 0), [16, S], 'dec_combine');
				return gpu.readF32(yb, 0, S * 2048);
			};
			const exact = await run(k.ATTN_DECODE);
			out[`decode exact vs f64: ${name}`] = compare(exact, ref);
			if (canDecode) {
				const fast = await run(k.ATTN_DECODE_SG);
				out[`decode subgroups vs f64: ${name}`] = compare(fast, ref);
				out[`decode subgroups vs exact: ${name}`] = compare(fast, exact);
			}
		}
		if (!canDecode) log('  decode subgroups: not available on this device, skipped');
	} finally {
		for (const x of bufs) gpu.free(x);
	}
	for (const [key, m] of Object.entries(out)) log(`  ${key}: ${fmt(m)}`);
	return out;
}

/**
 * Debug: how sparse fast mode's flash attention weights are on the NAR reference states (real
 * song latents): the share of P V key steps whose f16 weights are all zero for a whole subgroup
 * (2 row groups, 8 rows: the work a skip would save on 32-lane GPUs) and for one 16-lane row group.
 */
export async function attentionSparsity(
	b: WebGpuGgufBackend,
	ref: string,
	model: ModelFamily,
	quant: string,
	log: Log
) {
	const man = await manifest(ref);
	const cases = man.nar.filter((e) => e.model === model && e.quant === quant);
	if (!cases.length) throw new Error(`No NAR reference for ${model} ${quant}`);
	if (b.lm.fastPaths().flash !== 'sg64') throw new Error('attentionSparsity needs fast mode sg64');
	const out: Record<string, { steps: number; zeroSubgroup: number; zeroRowGroup: number }> = {};
	await b.loadAR(model, quant);
	const rows = Math.ceil(Math.max(...cases.map((c) => c.arLen)) / 256) * 256;
	await b.kvConfigure(cases.length, rows);
	for (let i = 0; i < cases.length; i++) {
		const ids = await i32(ref, `${cases[i].name}_ids.i32`);
		b.kvTrim(i, 0);
		await b.arForward(i, ids, PHASES.semantic.row0, PHASES.semantic.rows);
	}
	await b.unloadAR();
	await b.loadNAR(model, quant);
	const cnt = b.gpu.buffer(256, 'attn.count');
	try {
		for (let i = 0; i < cases.length; i++) {
			const c = cases[i];
			b.gpu.write(cnt, 0, new Uint32Array(4));
			b.lm.attnCount = cnt;
			const x = await f32(ref, `${c.name}_x.f32`);
			await b.narVelocity(x, c.T, c.arLen, i, c.t);
			b.lm.attnCount = null;
			const u = new Uint32Array(await b.gpu.read(cnt, 0, 16));
			const r = {
				steps: u[0],
				zeroSubgroup: u[1] / Math.max(1, u[0]),
				zeroRowGroup: u[2] / Math.max(1, u[3])
			};
			out[`${c.name} (T=${c.T}, prefix ${c.arLen}, t=${c.t.toFixed(2)})`] = r;
			log(
				`  ${c.name}: ${u[0]} key steps; all-zero P: ${(100 * r.zeroSubgroup).toFixed(1)}% of subgroup steps, ${(100 * r.zeroRowGroup).toFixed(1)}% of row-group steps`
			);
		}
	} finally {
		b.lm.attnCount = null;
		b.gpu.free(cnt);
		await b.unloadNAR();
		await b.kvFree();
	}
	return out;
}

/**
 * The 256 chain's latent upscaler with random weights against the CPU, no model file: its loader
 * and every kernel of it, over a song of more than one chunk of the group norm's statistics.
 */
export async function validateUpscaler(b: WebGpuGgufBackend, log: Log) {
	const { randomUpscaler } = await import('./cpuref');
	const { UpscalerRunner, freeUpscaler, loadUpscaler } = await import('./upscaler');
	const { WeightLoader } = await import('./weights');
	const { GGML } = await import('./gguf');
	const ref = randomUpscaler(7);
	const tensors = new Map<string, import('./gguf').GGUFTensorInfo>();
	const parts: Float32Array[] = [];
	let offset = 0;
	for (const [name, { shape, data }] of ref.weights) {
		const dims = [...shape].reverse();
		const info = { name, dims, type: GGML.F32, offset, bytes: data.byteLength };
		tensors.set(name, { ...info, elements: data.length });
		parts.push(data);
		offset += data.byteLength;
	}
	const bytes = new Uint8Array(await new Blob(parts as BlobPart[]).arrayBuffer());
	const src = {
		size: offset,
		read: async (o: number, n: number) => bytes.subarray(o, o + n)
	};
	const ld = new WeightLoader(b.gpu, src, { metadata: new Map(), tensors });
	const runner = new UpscalerRunner(b.gpu, await loadUpscaler(ld));
	runner.fast = b.lm.fastFor('gemm');
	const out: Record<string, Metrics> = {};
	try {
		for (const T of [1, 60]) {
			const x = Float32Array.from({ length: T * 64 }, () => ref.random() * 4);
			out[`${T} frames`] = compare(await runner.run(x, T), ref.forward(x, T));
			log(`  upscaler, ${T} frames: ${fmt(out[`${T} frames`])}`);
		}
	} finally {
		freeUpscaler(b.gpu, runner.w);
		runner.dispose();
	}
	return out;
}
