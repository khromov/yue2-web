// Validation against yue2.cpp reference dumps and benchmarks of the webgpu-gguf engine.
// Driven by the dev page src/routes/dev/webgpu-gguf (and tools/webgpu-gguf/run-validate.mjs);
// the dumps come from tools/webgpu-gguf/make-reference.mjs.

import type { DecoderId, ModelFamily, YuE2Backend } from '../../yue2/backend';
import { PHASES, type Phase } from '../../yue2/constants';
import { EACH_MOST } from '../../yue2/guess';
import { Session, planScore, type Selection } from '../../yue2/pipeline';
import { defaultRequest } from '../../yue2/request';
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

const median = (a: number[]) => {
	const s = [...a].sort((x, y) => x - y);
	const m = s.length >> 1;
	return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/**
 * Guessed score tokens (pipeline.ts writeAhead): ms per forward of 1 to EACH_MOST tokens of one
 * set (arForwardEach) at `kvRows` rows of cache, with the score's LM-head window and every
 * token's logits read back. The cache is trimmed back before each forward, as after a wrong
 * guess. The row counts take turns over several rounds, so that contention hits them alike, and
 * the medians are given (and the fastest forward of each). A one-set arForwardBatch step runs in
 * the same turns: it is the step of one row, so the two tell how far apart equal work measures.
 * `worthRows`: the extra rows a saved forward pays for (guess.ts RIGHT_IS_WORTH assumes 4).
 * `first_Nrow`: the first forward of N rows, which compiles and records that row count's step.
 */
export async function benchGuess(
	b: WebGpuGgufBackend,
	model: ModelFamily,
	quant: string,
	log: Log,
	kvRows = 1000,
	rounds = 6,
	reps = 6
) {
	const r: BenchResult = {};
	const { row0, rows } = PHASES.abc;
	await b.loadAR(model, quant);
	await b.kvConfigure(1, Math.ceil((kvRows + 2 * EACH_MOST) / 256) * 256);
	b.kvTrim(0, 0);
	await b.arForward(0, randomIds(kvRows, 200, 150000), row0, rows);
	const tok = randomIds(EACH_MOST, 200, 150000, 7);
	const set0 = Int32Array.of(0);
	// 0: the one-set arForwardBatch step; n: arForwardEach of n tokens
	const kinds = [0, ...Array.from({ length: EACH_MOST }, (_, i) => i + 1)];
	const forward = async (n: number) => {
		b.kvTrim(0, kvRows);
		const t0 = performance.now();
		if (n) await b.arForwardEach(0, tok.subarray(0, n), row0, rows);
		else await b.arForwardBatch(tok.subarray(0, 1), set0, row0, rows);
		return performance.now() - t0;
	};
	const name = (n: number) => (n ? `${n}row` : 'batch1');
	// warm-up: the pipelines compile, the step of each row count is recorded. The first forward
	// of a row count pays for that once a session (`first_`). batch1 goes first and takes the
	// decode step's own kernels with it; 1row then takes scratch for four rows, which drops that
	// recording, and records the step again
	for (const n of kinds) {
		r[`first_${name(n)}`] = +(await forward(n)).toFixed(1);
		await forward(n);
	}
	log(
		`  first forwards (compile, record): ${kinds.map((n) => `${name(n)} ${r[`first_${name(n)}`]} ms`).join(', ')}`
	);
	const made = b.lm.graphStats.recorded;
	const ms = new Map<number, number[]>(kinds.map((n) => [n, []]));
	for (let round = 0; round < rounds; round++)
		for (const n of kinds) for (let i = 0; i < reps; i++) ms.get(n)!.push(await forward(n));
	for (const n of kinds) {
		const a = ms.get(n)!;
		r[`ms_${name(n)}`] = +median(a).toFixed(2);
		r[`min_${name(n)}`] = +Math.min(...a).toFixed(2);
		log(
			`  ${n ? `${n} row(s) of one set` : 'arForwardBatch, one set'} at ${kvRows} rows: ${median(a).toFixed(2)} ms/forward (median of ${a.length}, fastest ${Math.min(...a).toFixed(2)})`
		);
	}
	const one = median(ms.get(1)!);
	const most = median(ms.get(EACH_MOST)!);
	// a right guess saves a forward of one row; a wrong one wastes a row of a longer forward
	const row = (most - one) / (EACH_MOST - 1);
	r.msPerExtraRow = +row.toFixed(2);
	r.worthRows = row > 0 ? +(one / row).toFixed(2) : 'no extra cost measured';
	r.recordedInTimedRounds = b.lm.graphStats.recorded - made;
	r.fast = JSON.stringify(b.lm.fastPaths());
	log(
		`  an extra row costs ${row.toFixed(2)} ms: a saved forward pays for ${r.worthRows} of them; ${r.recordedInTimedRounds} steps recorded while timing (0: all replayed)`
	);
	b.kvTrim(0, kvRows);
	return r;
}

/**
 * arForwardEach against a step a token: the logits of 1 to EACH_MOST tokens of one set read in
 * one forward, each row against the same token fed alone (a one-set arForwardBatch step), with
 * the score's LM-head window. The rows start inside a chunk of decode attention, run across a
 * chunk boundary (126: rows 126 to 129), and sit behind a long cache. A forward of one token is
 * the same recording as the step, so it must be bit-equal. Then stale rows: after a forward of
 * EACH_MOST tokens is trimmed away, a step a token must give the bits it gave before.
 * Per row: relative RMS, largest difference, and whether the top token is the same.
 */
export async function guessParity(
	b: WebGpuGgufBackend,
	model: ModelFamily,
	quant: string,
	log: Log
) {
	const { row0, rows } = PHASES.abc;
	await b.loadAR(model, quant);
	await b.kvConfigure(1, 1280);
	b.kvTrim(0, 0);
	const ids = randomIds(1100, 200, 150000, 3);
	const set0 = Int32Array.of(0);
	const cases: Record<string, { relRms: number; maxAbs: number; top: boolean }[][]> = {};
	let worst = 0;
	let tops = 0;
	let total = 0;
	let oneExact = true;
	let staleExact = true;
	for (const start of [5, 126, 1000]) {
		// the cache up to `start`: prefills, and the steps of the case before
		b.kvTrim(0, Math.min(start, b.kvLength(0)));
		if (b.kvLength(0) < start) await b.arForward(0, ids.subarray(b.kvLength(0), start), row0, 0);
		const next = ids.subarray(start, start + EACH_MOST);
		const step = async () => {
			b.kvTrim(0, start);
			const out: Float32Array[] = [];
			for (let i = 0; i < EACH_MOST; i++)
				out.push(await b.arForwardBatch(next.subarray(i, i + 1), set0, row0, rows));
			return out;
		};
		const ref = await step();
		const byRows: { relRms: number; maxAbs: number; top: boolean }[][] = [];
		for (let n = 1; n <= EACH_MOST; n++) {
			b.kvTrim(0, start);
			const got = await b.arForwardEach(0, next.subarray(0, n), row0, rows);
			if (got.length !== n * rows)
				throw new Error(`arForwardEach: ${got.length} logits for ${n} tokens of ${rows}`);
			const per = [];
			for (let i = 0; i < n; i++) {
				const m = compare(got.subarray(i * rows, (i + 1) * rows), ref[i], true);
				const top = m.argmax![0] === m.argmax![1];
				per.push({ relRms: m.relRms, maxAbs: m.maxAbs, top });
				// NaN counts as the worst
				if (!(m.relRms <= worst)) worst = m.relRms;
				if (top) tops++;
				total++;
				if (n === 1 && m.maxAbs !== 0) oneExact = false;
			}
			byRows.push(per);
			log(
				`  ${n} token(s) after ${start} rows: rel. RMS ${per.map((x) => x.relRms.toExponential(2)).join(' ')}, max abs ${per.map((x) => x.maxAbs.toExponential(2)).join(' ')}, top ${per.map((x) => (x.top ? 'same' : 'DIFFERENT')).join(' ')}`
			);
		}
		cases[`after${start}`] = byRows;
		// the rows of the last forward are stale now: steps must not see them
		const again = await step();
		for (let i = 0; i < EACH_MOST; i++)
			if (compare(again[i], ref[i]).maxAbs !== 0) staleExact = false;
		log(`  stale rows after ${start}: ${staleExact ? 'steps bit-equal' : 'STEPS DIFFER'}`);
	}
	const ok = worst <= 1e-4 && tops === total && oneExact && staleExact;
	log(
		`  guess parity ${ok ? 'OK' : 'FAILED'}: worst rel. RMS ${worst.toExponential(2)}, top token same in ${tops} of ${total} rows, one token ${oneExact ? 'bit-equal' : 'NOT bit-equal'} to a step, stale rows ${staleExact ? 'unseen' : 'SEEN'}`
	);
	return {
		ok,
		worstRelRms: worst,
		topSame: tops,
		rows: total,
		oneExact,
		staleExact,
		fast: b.lm.fastPaths(),
		cases
	};
}

/**
 * A backend's calls passed on one by one, with its decode forwards counted (`forwards`, and the
 * tokens they read in `rows`). `each` false: without arForwardEach, so the pipeline does not
 * guess. Pacing is left as it is set (no setPacing: a session would ask for the device's own).
 */
function counted(b: YuE2Backend, each: boolean) {
	const n = { forwards: 0, rows: 0, each: 0 };
	const w: YuE2Backend = {
		id: b.id,
		init: () => b.init(),
		loadAR: (...a) => b.loadAR(...a),
		unloadAR: () => b.unloadAR(),
		loadNAR: (...a) => b.loadNAR(...a),
		unloadNAR: () => b.unloadNAR(),
		loadVAE: (...a) => b.loadVAE(...a),
		unloadVAE: () => b.unloadVAE(),
		kvConfigure: (sets, rows) => b.kvConfigure(sets, rows),
		kvLength: (set) => b.kvLength(set),
		kvTrim: (set, len) => b.kvTrim(set, len),
		kvCopy: (src, dst) => b.kvCopy(src, dst),
		kvFree: () => b.kvFree(),
		arForward: (set, tokens, row0, rows) => b.arForward(set, tokens, row0, rows),
		arForwardBatch: (tokens, sets, row0, rows) => {
			n.forwards++;
			n.rows += tokens.length;
			return b.arForwardBatch(tokens, sets, row0, rows);
		},
		narVelocity: (...a) => b.narVelocity(...a),
		vaeDecode: (...a) => b.vaeDecode(...a),
		// as the engine says for this device (--kernels all guesses on one nobody has timed)
		get guesses() {
			return b.guesses;
		},
		// the backend is the caller's to dispose
		dispose: async () => {}
	};
	if (b.setFastMode) w.setFastMode = (on) => b.setFastMode!(on);
	if (each && b.arForwardEach)
		w.arForwardEach = (set, tokens, row0, rows) => {
			n.forwards++;
			n.each++;
			n.rows += tokens.length;
			return b.arForwardEach!(set, tokens, row0, rows);
		};
	return { backend: w, n };
}

/** What scoreAB gives a seed. */
export interface ScoreAB {
	sameScore: boolean;
	/** The first token the two scores differ at, or -1. */
	firstDifference: number;
	guess: {
		tokens: number;
		truncated: boolean;
		forwards: number;
		/** Tokens the forwards read: those written, the wrong guesses and the end token. */
		rows: number;
		guessed: number;
		right: number;
		/** Decode time: the median of the rounds, and the fastest round. */
		ms: number;
		msFastest: number;
		msPerToken: number;
	};
	plain: {
		tokens: number;
		truncated: boolean;
		forwards: number;
		ms: number;
		msFastest: number;
		msPerToken: number;
	};
	/**
	 * Time a token without guessing over time a token with (above 1, guessing paid): of the
	 * medians, and of the fastest rounds. The first round of each way compiles its kernels.
	 */
	plainOverGuess: number;
	plainOverGuessFastest: number;
}

/**
 * The score stage end to end, guessed and not: the pipeline's own planScore on this backend with
 * the default request at each seed, once as it is (in fast mode the tokens are guessed and
 * checked, pipeline.ts writeAhead) and once through the same backend without arForwardEach (a
 * forward a token), in turns over `rounds`. Gives, a seed: whether both ways wrote the same score
 * (they do unless the rounding of a several-row forward tipped a draw), the forwards made, the
 * tokens guessed and how many of them were right, and the decode time of each way (the median
 * of the rounds and the fastest, without the prompt's prefill) with their ratio. The score guard
 * is off: one try a plan. `maxTokens` > 0 cuts the scores short (a slow device).
 */
export async function scoreAB(
	b: YuE2Backend,
	sel: Selection,
	log: Log,
	o: { fast: boolean; seeds?: number[]; rounds?: number; maxTokens?: number }
) {
	const ways = [counted(b, true), counted(b, false)].map((c) => ({
		...c,
		session: new Session(async () => c.backend)
	}));
	const out: Record<string, ScoreAB> = {};
	for (const seed of o.seeds ?? [42]) {
		const req = { ...defaultRequest(), lmSeed: seed, fast: o.fast, scoreGuard: false };
		if (o.maxTokens)
			req.abcSampling = {
				...req.abcSampling,
				maxTokens: o.maxTokens,
				minTokens: Math.min(req.abcSampling.minTokens, o.maxTokens)
			};
		const ms: number[][] = [[], []];
		const runs: {
			ids: number[];
			truncated: boolean;
			forwards: number;
			rows: number;
			each: number;
		}[] = [];
		for (let round = 0; round < (o.rounds ?? 3); round++)
			// the ways take turns, and the first turn too
			for (const i of round % 2 ? [1, 0] : [0, 1]) {
				const w = ways[i];
				w.n.forwards = w.n.rows = w.n.each = 0;
				const p = await planScore(w.session, sel, req, () => {});
				// the tokenizer is read once
				ways[1 - i].session.tokenizer = w.session.tokenizer;
				const t = p.timings.score!;
				ms[i].push(t.ms - (t.prefillMs ?? 0));
				runs[i] = { ids: p.abcIds, truncated: p.truncated, ...w.n };
			}
		const [guess, plain] = runs;
		const differ = guess.ids.findIndex((id, k) => id !== plain.ids[k]);
		const same = guess.ids.length === plain.ids.length && differ < 0;
		// a guessing plan's last forward reads the end token, and the budget's last token with it;
		// a plan that did not guess (exact mode, an engine without arForwardEach) read a token a forward
		const sealing = guess.truncated ? 2 : 1;
		const guessed = guess.each ? guess.rows - sealing + 1 - guess.forwards : 0;
		const right = guess.each ? guess.ids.length + 1 - guess.forwards - (sealing - 1) : 0;
		const perToken = (i: number) => median(ms[i]) / Math.max(1, runs[i].ids.length);
		const fastest = (i: number) => Math.min(...ms[i]) / Math.max(1, runs[i].ids.length);
		const r: ScoreAB = {
			sameScore: same,
			firstDifference: same
				? -1
				: differ < 0
					? Math.min(guess.ids.length, plain.ids.length)
					: differ,
			guess: {
				tokens: guess.ids.length,
				truncated: guess.truncated,
				forwards: guess.forwards,
				rows: guess.rows,
				guessed,
				right,
				ms: Math.round(median(ms[0])),
				msFastest: Math.round(Math.min(...ms[0])),
				msPerToken: +perToken(0).toFixed(2)
			},
			plain: {
				tokens: plain.ids.length,
				truncated: plain.truncated,
				forwards: plain.forwards,
				ms: Math.round(median(ms[1])),
				msFastest: Math.round(Math.min(...ms[1])),
				msPerToken: +perToken(1).toFixed(2)
			},
			plainOverGuess: +(perToken(1) / perToken(0)).toFixed(3),
			plainOverGuessFastest: +(fastest(1) / fastest(0)).toFixed(3)
		};
		out[`seed${seed}`] = r;
		log(
			`  seed ${seed}: ${same ? 'the same score' : `scores differ from token ${r.firstDifference}`}; guessed: ${guess.ids.length} tokens in ${guess.forwards} forwards (${right} of ${guessed} guesses right), ${r.guess.msPerToken} ms/token; a forward a token: ${plain.ids.length} tokens in ${plain.forwards} forwards, ${r.plain.msPerToken} ms/token; ratio ${r.plainOverGuess} (fastest rounds ${r.plainOverGuessFastest})`
		);
	}
	return out;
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
	const t = o.gguf.tensors.get('model.embed_tokens.weight')!;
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
			const ti = o.gguf.tensors.get(`model.layers.0.${pn}.weight`)!;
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

/** A GEMM to time in tuneGemm: its tile and the fields of the profile it runs with. */
export interface GemmVariant {
	name: string;
	tile?: import('./kernels').GemmShape;
	kernels?: Partial<import('./fastprofile').FastProfile>;
}

/**
 * The sound tower's GEMM in several variants on synthetic weights, in turns over `rounds` rounds
 * (so that whatever disturbs the machine hits them alike): ms per product, the median of the
 * rounds with the fastest and the slowest. A round times `reps` products queued together.
 * Run it with `--kernels all`: a variant turns kernels off, never on (the self-test ran once).
 */
export async function tuneGemm(
	b: WebGpuGgufBackend,
	log: Log,
	variants: GemmVariant[],
	shapes: number[][],
	fmts: readonly ('q6k' | 'q8' | 'f32')[],
	rounds: number,
	reps: number
) {
	const { rowWords } = await import('./kernels');
	const gpu = b.gpu;
	const lm = b.lm;
	const out: Record<string, { median: number; min: number; max: number; gflops: number }> = {};
	const saved = {
		profile: lm.profile,
		shapes: [lm.gemmShape, lm.fastShape, lm.halfShape] as const
	};
	// the profile's fields change here without another self-test: it ran with every kernel on
	const apply = (v: GemmVariant) => {
		lm.profile = { ...saved.profile, ...v.kernels };
		[lm.gemmShape, lm.fastShape, lm.halfShape] = v.tile ? [v.tile, v.tile, v.tile] : saved.shapes;
	};
	try {
		for (const fmt of fmts)
			for (const [M, K, N] of shapes) {
				const rw = rowWords(fmt, K);
				const wb = gpu.buffer(N * rw * 4, 'bench.w');
				const words = new Uint32Array(N * rw);
				for (let i = 0; i < words.length; i++) words[i] = (Math.random() * 2 ** 32) >>> 0;
				if (fmt === 'q6k') for (let i = 52; i < words.length; i += 53) words[i] = 0x3a800000;
				if (fmt === 'q8')
					for (let r = 0; r < N; r++)
						for (let i = K / 4; i < rw; i++) words[r * rw + i] = 0x14001400;
				if (fmt === 'f32')
					for (let i = 0; i < words.length; i++) words[i] = 0x3c000000 + (words[i] & 0xffff);
				gpu.write(wb, 0, words);
				const w = { fmt, K, N, rw, parts: [{ buf: wb, row0: 0, rows: N }] };
				const x = lm.buf('bench.x', M * K * 4);
				const y = lm.buf('bench.y', M * N * 4);
				gpu.write(x, 0, testValues(M * K, 5));
				const ms: number[][] = variants.map(() => []);
				for (let round = 0; round < rounds; round++)
					for (let i = 0; i < variants.length; i++) {
						apply(variants[i]);
						lm.mm(w, x, 0, K, M, y, 0, N, { sound: true });
						await gpu.sync();
						const t0 = performance.now();
						for (let r = 0; r < reps; r++) lm.mm(w, x, 0, K, M, y, 0, N, { sound: true });
						await gpu.sync();
						ms[i].push((performance.now() - t0) / reps);
					}
				variants.forEach((v, i) => {
					const med = median(ms[i]);
					const r = {
						median: +med.toFixed(3),
						min: +Math.min(...ms[i]).toFixed(3),
						max: +Math.max(...ms[i]).toFixed(3),
						gflops: Math.round((2 * M * K * N) / med / 1e6)
					};
					out[`${v.name} ${fmt} M=${M} K=${K} N=${N}`] = r;
					log(
						`  ${v.name} ${fmt} M=${M} K=${K} N=${N}: ${r.median} ms (${r.min}-${r.max}), ${r.gflops} GFLOPS`
					);
				});
				gpu.free(wb);
			}
	} finally {
		lm.profile = saved.profile;
		[lm.gemmShape, lm.fastShape, lm.halfShape] = saved.shapes;
	}
	return out;
}

/** A flash attention to time in tuneFlash: the fields of the profile it runs with. */
export interface FlashVariant {
	name: string;
	kernels?: Partial<import('./fastprofile').FastProfile>;
}

/**
 * The sound tower's attention of one layer (S query rows over nA cached keys and S of its own) in
 * several variants on random inputs, in turns over `rounds` rounds: ms per layer, the median with
 * the fastest and the slowest, and each variant's relative RMS difference from the first one.
 * Run it with `--kernels all`: a variant turns kernels off, never on (the self-test ran once).
 */
export async function tuneFlash(
	b: WebGpuGgufBackend,
	log: Log,
	variants: FlashVariant[],
	S: number,
	nA: number,
	rounds: number,
	reps: number
) {
	const gpu = b.gpu;
	const lm = b.lm;
	const out: Record<string, { median: number; min: number; max: number; relRms: number }> = {};
	const saved = lm.profile;
	const half = (n: number, seed: number, spread: number) => {
		// f16 values in (-spread, spread), two a word
		const f = testValues(2 * n, seed);
		const h = new Uint16Array(new Float16Array(f.map((x) => (x * spread) / 2)).buffer);
		const w = new Uint32Array(n);
		for (let i = 0; i < n; i++) w[i] = h[2 * i] | (h[2 * i + 1] << 16);
		return w;
	};
	const bufs: GPUBuffer[] = [];
	const upload = (data: Uint32Array | Float32Array, name: string) => {
		const buf = gpu.buffer(Math.max(256, data.byteLength), name);
		gpu.write(buf, 0, data);
		bufs.push(buf);
		return buf;
	};
	try {
		const q = upload(testValues(S * 2048, 1), 'flash.q');
		const kc = upload(half(8 * nA * 64, 2, 2), 'flash.kc');
		const vc = upload(half(8 * nA * 64, 3, 2), 'flash.vc');
		const kb = upload(half(8 * S * 64, 4, 2), 'flash.kb');
		const vb = upload(half(8 * S * 64, 5, 2), 'flash.vb');
		const qh = gpu.buffer(Math.ceil(S / 32) * 32 * 2048 * 2, 'flash.qh');
		const y = gpu.buffer(S * 2048 * 4, 'flash.y');
		bufs.push(qh, y);
		// as narVelocity queues a layer's attention
		const run = () => {
			if (lm.flash2) lm.qHalf(q, qh, S);
			lm.flash(lm.flash2 ? qh : q, kc, vc, kb, vb, y, S, nA, S, 0, nA, S, 0xffffffff, 0, true);
		};
		const ms: number[][] = variants.map(() => []);
		const ys: Float32Array[] = [];
		for (let round = 0; round < rounds; round++)
			for (let i = 0; i < variants.length; i++) {
				lm.profile = { ...saved, ...variants[i].kernels };
				run();
				if (round === 0) ys.push(await gpu.readF32(y, 0, S * 2048));
				else await gpu.sync();
				const t0 = performance.now();
				for (let r = 0; r < reps; r++) run();
				await gpu.sync();
				ms[i].push((performance.now() - t0) / reps);
			}
		variants.forEach((v, i) => {
			const r = {
				median: +median(ms[i]).toFixed(3),
				min: +Math.min(...ms[i]).toFixed(3),
				max: +Math.max(...ms[i]).toFixed(3),
				relRms: compare(ys[i], ys[0]).relRms
			};
			out[v.name] = r;
			log(
				`  ${v.name} S=${S} keys ${nA + S}: ${r.median} ms (${r.min}-${r.max}), rel. RMS from ${variants[0].name} ${r.relRms.toExponential(2)}`
			);
		});
	} finally {
		lm.profile = saved;
		for (const x of bufs) gpu.free(x);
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
 * LM-head windows, arExtras (odd-position prefills, a decode run), arForwardEach (1 to 4 tokens
 * of one set in one forward, see the `each` section below), NAR velocities at T spanning
 * one to three row chunks (one with a tail of under 8 rows), the end-token forward to all three
 * streams or to the conditional one only (its KV row and the NAR on it), both decoders on the RS
 * latents (several tile seams) and on 2,600 frames (an interior tile), and sampler draws on the
 * logits. `vaeCore` forces the decoder's tile core (frames); decoders `none` skips them. A
 * binding limit set on the GPU beforehand (run-validate.mjs --bindingLimit) shrinks the tiles.
 * `quant` picks the weights; the inputs are the reference's of that quant, or of the model's
 * first quant when it has none (Q8_0). `sections` limits the run to some of ar, each, nar, vae.
 */
export async function captureOutputs(
	b: WebGpuGgufBackend,
	ref: string,
	model: ModelFamily,
	quant: string,
	decoders: DecoderId[],
	log: Log,
	vaeCore = 0,
	sections = ['ar', 'each', 'nar', 'vae']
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
		// arExtras needs four sequences; a model with fewer takes another's (they share the vocabulary)
		const four = man.lm.find((e) => e.seqs >= 4 && e.vocab === V);
		if (seqs.length < 4 && four)
			for (let i = seqs.length; i < 4; i++) seqs.push(await i32(ref, `${four.name}_ids_${i}.i32`));
		await arExtras(b, seqs, V, out, log);
	}
	if (sections.includes('each')) {
		// arForwardEach (the score's guessed tokens, pipeline.ts writeAhead), with the score's
		// window: tokens of one set in one forward inside a chunk of decode attention, from a
		// chunk's first row, across the chunks' boundary after a trim (stale rows behind), one and
		// two tokens, a sealing forward of two (no logits) and the step that reads what it wrote
		await b.loadAR(model, quant);
		const abc = PHASES.abc;
		const ids = randomIds(160, 200, 150000, 5);
		await b.kvConfigure(1, 256);
		b.kvTrim(0, 0);
		await b.arForward(0, ids.subarray(0, 125), abc.row0, 0);
		for (const [from, n] of [
			[125, 3],
			[128, 4],
			[126, 4],
			[130, 1],
			[131, 2]
		]) {
			b.kvTrim(0, from);
			out[`each-${from}+${n}`] = await b.arForwardEach(
				0,
				ids.subarray(from, from + n),
				abc.row0,
				abc.rows
			);
		}
		await b.arForwardEach(0, ids.subarray(133, 135), abc.row0, 0);
		out['each-then-decode'] = await b.arForwardBatch(
			ids.subarray(135, 136),
			Int32Array.of(0),
			abc.row0,
			abc.rows
		);
		log('  each outputs: forwards of 3, 4, 4, 1 and 2 tokens of one set, then a step');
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
 * between the tiles). Returns the differing outputs per weight. In fast mode also the sound
 * tower's f16 GEMM, where it runs: its large tile, the small one and the 64 x 128 one.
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
	const savedHalf = lm.halfShape;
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
				// NaN before each run: an output a tile skips must not read as the last tile's
				const nan = new Uint32Array(M * w.N).fill(0x7fc00000);
				const got: Uint32Array[] = [];
				// fast mode: its own large tile against the small one (both FMA, k in order), when its
				// GEMM is in use (a self-test failure or no self-test leaves the exact tiles)
				const fastGemm = lm.fastFor('gemm');
				for (const sh of fastGemm ? [GEMM_FAST, GEMM_SMALL] : [GEMM_SHAPE, GEMM_SMALL]) {
					if (fastGemm) lm.fastShape = sh;
					else lm.gemmShape = sh;
					b.gpu.write(y, 0, nan);
					lm.mm(w, x, 0, w.K, M, y, 0, w.N);
					got.push(new Uint32Array((await b.gpu.readF32(y, 0, M * w.N)).buffer));
				}
				let differing = 0;
				for (let i = 0; i < got[0].length; i++) if (got[0][i] !== got[1][i]) differing++;
				out[`${name} ${w.fmt} [${M} x ${w.K}] x [${w.N}]`] = { n: got[0].length, differing };
				if (lm.halfGemm) {
					const half: Uint32Array[] = [];
					for (const sh of [savedHalf, GEMM_SMALL, GEMM_FAST]) {
						lm.halfShape = sh;
						b.gpu.write(y, 0, nan);
						lm.mm(w, x, 0, w.K, M, y, 0, w.N, { sound: true });
						half.push(new Uint32Array((await b.gpu.readF32(y, 0, M * w.N)).buffer));
					}
					let d = 0;
					for (let i = 0; i < half[0].length; i++)
						if (half[0][i] !== half[1][i] || half[0][i] !== half[2][i]) d++;
					out[`${name} ${w.fmt} [${M} x ${w.K}] x [${w.N}] f16, three tiles`] = {
						n: half[0].length,
						differing: d
					};
				}
			} finally {
				b.gpu.free(x);
				b.gpu.free(y);
			}
		}
	} finally {
		lm.gemmShape = saved;
		lm.fastShape = savedFast;
		lm.halfShape = savedHalf;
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
 * kernels: flash (ATTN_FLASH_SG64 and the sound tower's ATTN_FLASH_SG2 vs ATTN_FLASH_F16_64) over
 * partial query and key tiles, unmasked over both key sources and causal from the cache, and the
 * sound tower's kernel also in chunks of query rows, as a paced pass queues it (the same bits);
 * decode (ATTN_DECODE_SG vs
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
	const canSg2 = b.lm.flash2;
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
			if (canSg2) {
				// its Q scaled and rounded to f16 first; then the same rows in chunks of 64 and the rest
				const qh = gpu.buffer(Math.ceil(S / 32) * 32 * 2048 * 2, 'attn.qh');
				bufs.push(qh);
				b.lm.qHalf(qb, qh, S);
				const sg2 = (s: number, q0: number) =>
					gpu.dispatch(
						k.ATTN_FLASH_SG2,
						[qh, kc, vc, kb, vb, yb],
						p(
							s,
							nA,
							nB,
							0,
							nA,
							Math.max(1, nB),
							causal0 < 0 ? 0xffffffff : causal0 + q0,
							q0,
							q0,
							['f', scale],
							0,
							0
						),
						[Math.ceil(s / 32), 8],
						'attn_test'
					);
				sg2(S, 0);
				const fast = await gpu.readF32(yb, 0, S * 2048);
				out[`flash sg2 vs f64: ${name}`] = compare(fast, ref);
				out[`flash sg2 vs f16x64: ${name}`] = compare(fast, exact);
				gpu.write(yb, 0, new Float32Array(S * 2048));
				for (let q0 = 0; q0 < S; q0 += 64) sg2(Math.min(64, S - q0), q0);
				const chunked = await gpu.readF32(yb, 0, S * 2048);
				const [x, c] = [new Uint32Array(fast.buffer), new Uint32Array(chunked.buffer)];
				let differing = 0;
				for (let i = 0; i < x.length; i++) if (x[i] !== c[i]) differing++;
				out[`flash sg2 in chunks of 64 rows vs whole: ${name}`] = compare(chunked, fast);
				log(
					`  flash sg2 in chunks of 64 rows: ${differing} of ${x.length} values differ (${name})`
				);
				if (differing) throw new Error(`flash sg2: ${differing} values differ between row chunks`);
			}
		}
		if (!canSg64) log('  flash sg64: not available on this device, skipped');
		if (!canSg2) log('  flash sg2: not available on this device, skipped');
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
	// the counting kernel is ATTN_FLASH_SG64's: the sound tower runs that one here
	const profile = b.lm.profile;
	b.lm.profile = { ...profile, flash2: false };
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
		b.lm.profile = profile;
		b.lm.attnCount = null;
		b.gpu.free(cnt);
		await b.unloadNAR();
		await b.kvFree();
	}
	return out;
}

/** The NAR reference cases of a model: those of `quant`, else of another quant (their inputs). */
async function narCases(ref: string, model: ModelFamily, quant: string) {
	const man = await manifest(ref);
	const all = man.nar.filter((e) => e.model === model);
	const cases = all.filter((e) => e.quant === quant);
	if (!all.length) throw new Error(`No NAR reference for ${model}`);
	return cases.length ? cases : all.filter((e) => e.quant === all[0].quant);
}

/**
 * How far fast mode's sound tower drifts from exact mode's on the NAR reference inputs (those
 * of another quant where `quant` has none): the velocity with the sound tower's f16 kernels,
 * and without them, each against the exact kernels' velocity. No yue2.cpp reference needed.
 */
export async function narDrift(
	b: WebGpuGgufBackend,
	ref: string,
	model: ModelFamily,
	quant: string,
	log: Log
) {
	const cases = await narCases(ref, model, quant);
	const out: Record<string, Metrics> = {};
	const lm = b.lm;
	const was = lm.fast;
	const profile = lm.profile;
	await b.loadAR(model, quant);
	const rows = Math.ceil(Math.max(...cases.map((c) => c.arLen)) / 256) * 256;
	await b.kvConfigure(cases.length, rows);
	// the prefixes by the exact kernels: all three velocities read the same cache
	await b.setFastMode(false);
	for (let i = 0; i < cases.length; i++) {
		const ids = await i32(ref, `${cases[i].name}_ids.i32`);
		b.kvTrim(i, 0);
		await b.arForward(i, ids, PHASES.semantic.row0, PHASES.semantic.rows);
	}
	await b.unloadAR();
	await b.loadNAR(model, quant);
	try {
		for (let i = 0; i < cases.length; i++) {
			const c = cases[i];
			const x = await f32(ref, `${c.name}_x.f32`);
			await b.setFastMode(false);
			const exact = await b.narVelocity(x, c.T, c.arLen, i, c.t);
			await b.setFastMode(true);
			const fast = await b.narVelocity(x, c.T, c.arLen, i, c.t);
			lm.profile = { ...profile, gemmHalf: false, flash2: false };
			const plain = await b.narVelocity(x, c.T, c.arLen, i, c.t);
			lm.profile = profile;
			const name = `${model} ${quant} T=${c.T}, prefix ${c.arLen}`;
			out[
				`${name}: fast (${lm.fastPaths().soundGemm || 'no f16 GEMM'}, ${lm.fastPaths().soundFlash || 'no f16 attention'}) vs exact`
			] = compare(fast, exact);
			out[`${name}: fast without the f16 kernels vs exact`] = compare(plain, exact);
		}
	} finally {
		lm.profile = profile;
		await b.setFastMode(was);
		await b.unloadNAR();
		await b.kvFree();
	}
	for (const [k, m] of Object.entries(out)) log(`  ${k}: ${fmt(m)}`);
	return out;
}

/**
 * Debug: how near the sound tower's f16 kernels come to the f16 range (65,504) on the NAR
 * reference states and on noise at several times. Per product (qkv, o, gate / up, down) the
 * largest f16 sum of a K step and the largest input, and attention's largest f16 P V sum of a key
 * tile, over all layers, with the layer of each.
 */
export async function halfRange(
	b: WebGpuGgufBackend,
	ref: string,
	model: ModelFamily,
	quant: string,
	log: Log
) {
	const cases = await narCases(ref, model, quant);
	if (!b.lm.halfGemm && !b.lm.flash2)
		throw new Error('halfRange needs fast mode with gemmHalf or flash2');
	type Site = { sum: number; input: number; layers: number[] };
	const out: Record<string, Record<string, Site> | { bound: number; layer: number }> = {};
	/**
	 * The most |V| can be in a tower, whatever its input: V = W_v (x g) with x of unit RMS over
	 * 2048 dims (the RMSNorm before it) and g the norm's weight, so |V_i| <= sqrt(2048) |W_i g|.
	 * W_v g comes from the exact GEMM on the rows of diag(g).
	 */
	const vBound = async (layers: import('./model').Layer[]) => {
		const lm = b.lm;
		const x = b.gpu.buffer(2048 * 2048 * 4, 'half.diag');
		const y = b.gpu.buffer(2048 * 1024 * 4, 'half.wv');
		const fast = lm.fast;
		lm.fast = false;
		let bound = 0;
		let layer = 0;
		try {
			for (let l = 0; l < layers.length; l++) {
				const g = new Float32Array(await b.gpu.read(layers[l].inNorm, 0, 2048 * 4));
				const diag = new Float32Array(2048 * 2048);
				for (let k = 0; k < 2048; k++) diag[k * 2049] = g[k];
				b.gpu.write(x, 0, diag);
				lm.mm(layers[l].qkv, x, 0, 2048, 2048, y, 0, 1024, { r0: 3072, rows: 1024 });
				const wv = await b.gpu.readF32(y, 0, 2048 * 1024);
				for (let i = 0; i < 1024; i++) {
					let ss = 0;
					for (let k = 0; k < 2048; k++) ss += wv[k * 1024 + i] ** 2;
					const m = Math.sqrt(2048 * ss);
					if (m > bound) [bound, layer] = [m, l];
				}
			}
		} finally {
			lm.fast = fast;
			b.gpu.free(x);
			b.gpu.free(y);
		}
		return { bound, layer };
	};
	await b.loadAR(model, quant);
	out['|V| bound, AR tower'] = await vBound(b.lm.ar!.layers);
	const rows = Math.ceil(Math.max(...cases.map((c) => c.arLen)) / 256) * 256;
	await b.kvConfigure(cases.length, rows);
	for (let i = 0; i < cases.length; i++) {
		const ids = await i32(ref, `${cases[i].name}_ids.i32`);
		b.kvTrim(i, 0);
		await b.arForward(i, ids, PHASES.semantic.row0, PHASES.semantic.rows);
	}
	await b.unloadAR();
	await b.loadNAR(model, quant);
	out['|V| bound, sound tower'] = await vBound(b.lm.nar!.layers);
	for (const k of ['|V| bound, AR tower', '|V| bound, sound tower'])
		log(`  ${k}: ${JSON.stringify(out[k])}`);
	const L = b.lm.cfg!.layers;
	const cnt = b.gpu.buffer(L * 10 * 4, 'half.probe');
	const sites = ['qkv', 'o', 'gate/up', 'down', 'attention'];
	try {
		for (let i = 0; i < cases.length; i++) {
			const c = cases[i];
			const refx = await f32(ref, `${c.name}_x.f32`);
			// Box-Muller noise, as the solver starts from
			const noise = new Float32Array(c.T * 64);
			let s = 99;
			const u = () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) + 0.5) / 2 ** 32;
			for (let k = 0; k < noise.length; k++)
				noise[k] = Math.sqrt(-2 * Math.log(u())) * Math.cos(2 * Math.PI * u());
			const runs: [string, Float32Array, number][] = [
				[`reference x, t=${c.t.toFixed(2)}`, refx, c.t],
				['noise, t=1', noise, 1],
				['noise, t=0.5', noise, 0.5],
				['reference x, t=0.02', refx, 0.02],
				['10 x noise, t=1', noise.map((v) => 10 * v), 1]
			];
			for (const [name, x, t] of runs) {
				b.gpu.write(cnt, 0, new Uint32Array(L * 10));
				b.lm.halfProbe = cnt;
				const v = await b.narVelocity(x, c.T, c.arLen, i, t);
				b.lm.halfProbe = null;
				const f = new Float32Array(await b.gpu.read(cnt, 0, L * 10 * 4));
				const r: Record<string, Site> = {};
				sites.forEach((site, k) => {
					const at: Site = { sum: 0, input: 0, layers: [0, 0] };
					for (let l = 0; l < L; l++) {
						const [sm, xm] = [f[(l * 5 + k) * 2], f[(l * 5 + k) * 2 + 1]];
						if (sm > at.sum) [at.sum, at.layers[0]] = [sm, l];
						if (xm > at.input) [at.input, at.layers[1]] = [xm, l];
					}
					r[site] = at;
				});
				let bad = 0;
				for (const y of v) if (!Number.isFinite(y)) bad++;
				out[`${c.name}: ${name}`] = r;
				log(
					`  ${c.name} (T=${c.T}): ${name}: ${sites.map((k) => `${k} sum ${r[k].sum.toFixed(1)} (layer ${r[k].layers[0]})${k === 'attention' ? '' : `, input ${r[k].input.toFixed(1)} (layer ${r[k].layers[1]})`}`).join('; ')}; non-finite velocities ${bad}`
				);
			}
		}
	} finally {
		b.lm.halfProbe = null;
		b.gpu.free(cnt);
		await b.unloadNAR();
		await b.kvFree();
	}
	return out;
}

/**
 * A probe, not part of the engine: the GEMM's products on Chrome's experimental subgroup matrices
 * (`chromium_experimental_subgroup_matrix`, behind --enable-unsafe-webgpu; on Metal 8 x 8 x 8
 * matrix-unit products, f32 x f32 -> f32 and f16 x f16 -> f16) next to the engine's fastest stock
 * GEMM, in turns. The probe's operands are plain f16 or f32 arrays in device memory (X [M, K],
 * W [N, K]: no dequantizing): each subgroup takes a 32 x 64 tile of outputs, loads 8 x 8 blocks
 * of X and of W^T for every 8 k and multiply-accumulates 32 result blocks. Three kernels:
 *   'f32': f32 operands and sums;
 *   'f16': f16 operands and f16 sums over all of K (the matrix units' rate; no use to the engine);
 *   'f16 to f32': f16 sums of 32 k, as the engine's f16 GEMM makes them, that go through shared
 *   memory into f32 sums held by the lanes (the device has no f16 x f16 -> f32 product).
 * It runs on a device of its own, on small integers, so that every output can be checked exactly.
 */
export async function benchSubgroupMatrix(
	b: WebGpuGgufBackend,
	log: Log,
	[M, K, N]: number[],
	rounds: number,
	reps: number
) {
	const FEATURE = 'chromium-experimental-subgroup-matrix';
	const out: Record<string, unknown> = {};
	const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
	if (!adapter?.features.has(FEATURE)) {
		log(`  no ${FEATURE} on this adapter (Chrome needs --enable-unsafe-webgpu)`);
		return { available: false };
	}
	const configs = (adapter.info as unknown as { subgroupMatrixConfigs?: object[] })
		.subgroupMatrixConfigs;
	out.configs = configs?.map((c) => {
		const o = c as Record<string, unknown>;
		return `${String(o.componentType)}->${String(o.resultComponentType)} M${String(o.M)} N${String(o.N)} K${String(o.K)}`;
	});
	log(`  subgroup matrix configurations: ${JSON.stringify(out.configs)}`);
	if (M % 64 || N % 64 || K % 32) throw new Error('benchSubgroupMatrix: M % 64, N % 64, K % 32');
	const features = [FEATURE, 'subgroups', 'shader-f16'].filter((f) => adapter.features.has(f));
	const device = await adapter.requestDevice({
		requiredFeatures: features as GPUFeatureName[],
		requiredLimits: {
			maxBufferSize: adapter.limits.maxBufferSize,
			maxStorageBufferBindingSize: adapter.limits.maxStorageBufferBindingSize
		}
	});
	const errors: string[] = [];
	device.addEventListener('uncapturederror', (e) => errors.push(e.error.message));
	type Mode = 'f32' | 'f16' | 'f16 to f32';
	// the layout argument moved from a parameter to a template argument between Chrome versions
	const kernel = (mode: Mode, template: boolean, [TA, TB]: number[]) => {
		const T = mode === 'f32' ? 'f32' : 'f16';
		const flush = mode === 'f16 to f32';
		const load = (type: string, buf: string, off: string, colMajor: boolean) =>
			template
				? `subgroupMatrixLoad<${type}, ${colMajor ? 'col_major' : 'row_major'}>(&${buf}, ${off}, ${K}u)`
				: `subgroupMatrixLoad<${type}>(&${buf}, ${off}, ${colMajor}, ${K}u)`;
		const store = (buf: string, off: string, v: string, stride: number) =>
			template
				? `subgroupMatrixStore<row_major>(&${buf}, ${off}, ${v}, ${stride}u);`
				: `subgroupMatrixStore(&${buf}, ${off}, ${v}, false, ${stride}u);`;
		const rep = (n: number, f: (i: number) => string) =>
			Array.from({ length: n }, (_, i) => f(i)).join('\n');
		// a tile of TA x TB blocks of 8 x 8 outputs
		const blocks = TA * TB;
		const bi = (i: number) => Math.floor(i / TB);
		const bj = (i: number) => i % TB;
		const step = (
			k: string,
			ind: string
		) => `${rep(TA, (i) => `${ind}let l${i} = ${load('L', 'X', `(m0 + ${8 * i}u) * ${K}u + ${k}`, false)};`)}
${rep(TB, (j) => `${ind}let r${j} = ${load('R', 'W', `(n0 + ${8 * j}u) * ${K}u + ${k}`, true)};`)}
${rep(blocks, (i) => `${ind}c${i} = subgroupMatrixMultiplyAccumulate(l${bi(i)}, r${bj(i)}, c${i});`)}`;
		return /* wgsl */ `
enable chromium_experimental_subgroup_matrix;
enable subgroups;
${T === 'f16' ? 'enable f16;' : ''}
diagnostic(off, chromium_experimental.subgroup_matrix_uniformity);
alias L = subgroup_matrix_left<${T}, 8, 8>;
alias R = subgroup_matrix_right<${T}, 8, 8>;
alias C = subgroup_matrix_result<${T}, 8, 8>;
@group(0) @binding(0) var<storage, read> X: array<${T}>;
@group(0) @binding(1) var<storage, read> W: array<${T}>;
@group(0) @binding(2) var<storage, read_write> Y: array<${flush ? 'vec4<f32>' : T}>;
${flush ? "var<workgroup> S: array<f16, 2048>;   // the tile's f16 sums of 32 k, [32 rows][64]" : ''}
@compute @workgroup_size(32)
fn main(@builtin(workgroup_id) wid: vec3<u32>, @builtin(local_invocation_index) li: u32) {
  let m0 = wid.y * ${8 * TA}u;
  let n0 = wid.x * ${8 * TB}u;
${
	flush
		? `${rep(16, (t) => `  var a${t} = vec4<f32>(0.0);`)}
  for (var k0 = 0u; k0 < ${K}u; k0 += 32u) {
${rep(32, (i) => `    var c${i} = C();`)}
    for (var k = k0; k < k0 + 32u; k += 8u) {
${step('k', '      ')}
    }
${rep(32, (i) => `    ${store('S', `${64 * 8 * (i >> 3) + 8 * (i & 7)}u`, `c${i}`, 64)}`)}
    workgroupBarrier();
    // lane li holds the tile's vec4 li + 32 t (16 a row): their f32 sums
${rep(16, (t) => `    { let o = 4u * (li + ${32 * t}u); a${t} += vec4<f32>(vec4<f16>(S[o], S[o + 1u], S[o + 2u], S[o + 3u])); }`)}
    workgroupBarrier();
  }
${rep(16, (t) => `  { let e = li + ${32 * t}u; Y[((m0 + e / 16u) * ${N}u + n0) / 4u + e % 16u] = a${t}; }`)}`
		: `${rep(blocks, (i) => `  var c${i} = C();`)}
  for (var k0 = 0u; k0 < ${K}u; k0 += 8u) {
${step('k0', '    ')}
  }
${rep(blocks, (i) => `  ${store('Y', `(m0 + ${8 * bi(i)}u) * ${N}u + n0 + ${8 * bj(i)}u`, `c${i}`, N)}`)}`
}
}`;
	};
	// integers small enough for every sum to be exact, in f16 too (|sum| < 2048)
	const xi = new Int8Array(M * K);
	const wi = new Int8Array(N * K);
	let seed = 7;
	const next = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) >>> 30;
	for (let i = 0; i < xi.length; i++) xi[i] = next() - 2;
	for (let i = 0; i < wi.length; i++) wi[i] = next() - 2;
	const expect = (m: number, n: number) => {
		let s = 0;
		for (let k = 0; k < K; k++) s += xi[m * K + k] * wi[n * K + k];
		return s;
	};
	const buffers: GPUBuffer[] = [];
	const buffer = (data: ArrayBufferView | number) => {
		const size = typeof data === 'number' ? data : data.byteLength;
		const buf = device.createBuffer({
			size: Math.ceil(size / 4) * 4,
			usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC
		});
		if (typeof data !== 'number')
			device.queue.writeBuffer(buf, 0, data as ArrayBufferView<ArrayBuffer>);
		buffers.push(buf);
		return buf;
	};
	type Probe = { name: string; run: () => void; check: () => Promise<number> };
	const probes: Probe[] = [];
	try {
		const operands: Partial<Record<'f16' | 'f32', [GPUBuffer, GPUBuffer]>> = {};
		// output tiles of 32 x 64 a subgroup, and smaller and larger ones for the plain kernels
		const cases: [Mode, number[]][] = [
			['f32', [4, 8]],
			['f32', [2, 4]],
			['f32', [8, 8]],
			['f16', [4, 8]],
			['f16', [2, 4]],
			['f16', [8, 8]],
			['f16 to f32', [4, 8]]
		];
		for (const [mode, tile] of cases) {
			const T = mode === 'f32' ? 'f32' : 'f16';
			if (T === 'f16' && !features.includes('shader-f16')) continue;
			let pipeline: GPUComputePipeline | null = null;
			let why = '';
			for (const template of [false, true]) {
				device.pushErrorScope('validation');
				const module = device.createShaderModule({ code: kernel(mode, template, tile) });
				const p = await device
					.createComputePipelineAsync({ layout: 'auto', compute: { module, entryPoint: 'main' } })
					.catch((e: unknown) => {
						why = e instanceof Error ? e.message : String(e);
						return null;
					});
				const err = await device.popErrorScope();
				if (p && !err) {
					pipeline = p;
					break;
				}
				why = err?.message ?? why;
			}
			if (!pipeline) {
				why = why.split('\n').slice(0, 2).join(' ');
				log(`  ${mode}: the kernel does not compile (${why})`);
				out[`${mode} error`] = why;
				continue;
			}
			operands[T] ??= [
				buffer(T === 'f16' ? Float16Array.from(xi) : Float32Array.from(xi)),
				buffer(T === 'f16' ? Float16Array.from(wi) : Float32Array.from(wi))
			];
			const [x, w] = operands[T];
			// the f16 kernel stores f16 sums, the others f32
			const half = mode === 'f16';
			const y = buffer(M * N * (half ? 2 : 4));
			const bg = device.createBindGroup({
				layout: pipeline.getBindGroupLayout(0),
				entries: [x, w, y].map((buf, binding) => ({ binding, resource: { buffer: buf } }))
			});
			const pl = pipeline;
			probes.push({
				name: `subgroup matrix, ${mode === 'f32' ? 'f32 sums' : mode === 'f16' ? 'f16 sums' : 'f16 sums of 32 k into f32'}, ${8 * tile[0]} x ${8 * tile[1]} a subgroup`,
				run: () => {
					const enc = device.createCommandEncoder();
					const pass = enc.beginComputePass();
					pass.setPipeline(pl);
					pass.setBindGroup(0, bg);
					pass.dispatchWorkgroups(N / (8 * tile[1]), M / (8 * tile[0]));
					pass.end();
					device.queue.submit([enc.finish()]);
				},
				// the first row, one in the middle and the last against the integer sums
				check: async () => {
					const bytes = N * (half ? 2 : 4);
					const rb = device.createBuffer({
						size: 3 * bytes,
						usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST
					});
					const rows = [0, (M >> 1) + 5, M - 1];
					const enc = device.createCommandEncoder();
					rows.forEach((m, i) => enc.copyBufferToBuffer(y, m * bytes, rb, i * bytes, bytes));
					device.queue.submit([enc.finish()]);
					await rb.mapAsync(GPUMapMode.READ);
					const raw = rb.getMappedRange().slice(0);
					rb.destroy();
					const got = half ? new Float16Array(raw) : new Float32Array(raw);
					let wrong = 0;
					rows.forEach((m, i) => {
						for (let n = 0; n < N; n++) if (got[i * N + n] !== expect(m, n)) wrong++;
					});
					return wrong;
				}
			});
		}
		// the engine's stock GEMM of the sound tower on Q6_K weights of the same shape
		const { rowWords } = await import('./kernels');
		const gpu = b.gpu;
		const lm = b.lm;
		const rw = rowWords('q6k', K);
		const wb = gpu.buffer(N * rw * 4, 'bench.w');
		const words = new Uint32Array(N * rw);
		for (let i = 0; i < words.length; i++) words[i] = (Math.random() * 2 ** 32) >>> 0;
		for (let i = 52; i < words.length; i += 53) words[i] = 0x3a800000;
		gpu.write(wb, 0, words);
		const qw = { fmt: 'q6k' as const, K, N, rw, parts: [{ buf: wb, row0: 0, rows: N }] };
		const sx = lm.buf('bench.x', M * K * 4);
		const sy = lm.buf('bench.y', M * N * 4);
		const stock = lm.halfGemm ? 'f16 sums of 32 k' : lm.fastFor('gemm') ? 'f32 FMA' : 'exact';
		const ms: number[][] = [[], ...probes.map(() => [])];
		for (let round = 0; round <= rounds; round++) {
			// round 0 warms up
			const t0 = performance.now();
			for (let r = 0; r < reps; r++) lm.mm(qw, sx, 0, K, M, sy, 0, N, { sound: true });
			await gpu.sync();
			if (round) ms[0].push((performance.now() - t0) / reps);
			for (let i = 0; i < probes.length; i++) {
				const t1 = performance.now();
				for (let r = 0; r < reps; r++) probes[i].run();
				await device.queue.onSubmittedWorkDone();
				if (round) ms[i + 1].push((performance.now() - t1) / reps);
			}
		}
		gpu.free(wb);
		const report = (name: string, t: number[], wrong?: number) => {
			const med = median(t);
			const r = {
				median: +med.toFixed(3),
				min: +Math.min(...t).toFixed(3),
				max: +Math.max(...t).toFixed(3),
				gflops: Math.round((2 * M * K * N) / med / 1e6),
				wrong
			};
			out[name] = r;
			log(
				`  ${name} M=${M} K=${K} N=${N}: ${r.median} ms (${r.min}-${r.max}), ${r.gflops} GFLOPS${wrong === undefined ? '' : `, ${wrong} of ${3 * N} checked outputs wrong`}`
			);
		};
		report(`stock GEMM (${stock}, Q6_K weights dequantized)`, ms[0]);
		for (let i = 0; i < probes.length; i++)
			report(`${probes[i].name} (plain operands)`, ms[i + 1], await probes[i].check());
		if (errors.length) out.errors = errors.slice(0, 5);
	} finally {
		for (const x of buffers) x.destroy();
		device.destroy();
	}
	return out;
}
