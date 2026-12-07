// Backend test bench (dev only), driven by tools/onnx/browser/run.mjs:
//  - runCase: replays the validation scenario of tools/onnx/make_case.py through the real
//    onnx-webgpu backend and compares every output with the PyTorch reference and ORT CPU.
//  - bench: the performance figures (prefill, decode with 1 and 3 sets, NAR at several T, VAE).

import type { DecoderId, ModelFamily, YuE2Backend } from '../../../lib/yue2/backend';
import { PHASES } from '../../../lib/yue2/constants';
import { setModelBaseOverride } from '../../../lib/yue2/models';

type BlobInfo = { dtype: string; shape: number[]; offset: number; length: number };
type Op = Record<string, unknown> & { op: string };

/** The device limits of the last backend made (bench reports them). */
let lastLimits: Record<string, number> | undefined;

async function backend(models: string): Promise<YuE2Backend> {
	setModelBaseOverride(models);
	const { createBackend } = await import('../../../lib/engines/onnx/engine');
	const b = await createBackend();
	lastLimits = (await b.init()).limits;
	return b;
}

function stats(got: Float32Array, want: Float32Array) {
	let dot = 0,
		ng = 0,
		nw = 0,
		maxAbs = 0,
		ag = 0,
		aw = 0;
	for (let i = 0; i < want.length; i++) {
		const g = got[i],
			w = want[i];
		dot += g * w;
		ng += g * g;
		nw += w * w;
		maxAbs = Math.max(maxAbs, Math.abs(g - w));
		if (g > got[ag]) ag = i;
		if (w > want[aw]) aw = i;
	}
	return {
		cos: dot / Math.sqrt(ng * nw),
		maxAbs,
		argmaxEq: ag === aw,
		finite: Number.isFinite(dot)
	};
}

/**
 * Abort a music-tower load after `afterMs`, check it rejects with the signal's reason, then load
 * again and run one forward: an aborted load must leave nothing half-built behind.
 */
export async function abortLoad(
	models: string,
	model: ModelFamily,
	weights: string,
	afterMs = 1500
) {
	const b = await backend(models);
	const ac = new AbortController();
	const reason = new Error('test abort');
	const t0 = performance.now();
	setTimeout(() => ac.abort(reason), afterMs);
	let rejectedWith: string | null = null;
	let sameReason = false;
	try {
		await b.loadAR(model, weights, undefined, ac.signal);
	} catch (e) {
		rejectedWith = String(e);
		sameReason = e === reason;
	}
	const abortedAfterMs = performance.now() - t0;
	await b.loadAR(model, weights);
	await b.kvConfigure(1, 256);
	const sem = PHASES.semantic;
	const logits = await b.arForward(0, Int32Array.from([151643, 1, 2, 3]), sem.row0, sem.rows);
	let finite = true;
	for (const v of logits) if (!Number.isFinite(v)) finite = false;
	await b.dispose();
	return {
		rejectedWith,
		sameReason,
		abortedAfterMs,
		reloadedForwardFinite: finite,
		rows: logits.length
	};
}

export async function runCase(
	models: string,
	caseBase: string,
	model: ModelFamily,
	weights: string,
	/** query rows per NAR attention run, as validate_cpu.py --nar-chunk (0: the engine's choice) */
	narChunk = 64
) {
	const g = globalThis as { __onnxNarChunk?: number };
	const prevChunk = g.__onnxNarChunk;
	g.__onnxNarChunk = narChunk > 0 ? narChunk : undefined;
	try {
		return await runCaseInner(models, caseBase, model, weights);
	} finally {
		g.__onnxNarChunk = prevChunk;
	}
}

async function runCaseInner(models: string, caseBase: string, model: ModelFamily, weights: string) {
	const meta = (await (await fetch(`${caseBase}.json`)).json()) as {
		scenario: Op[];
		blobs: Record<string, BlobInfo>;
	};
	const bin = await (await fetch(`${caseBase}.bin`)).arrayBuffer();
	const blob = (k: string) => {
		const b = meta.blobs[k];
		if (!b) throw new Error('missing ' + k);
		const s = bin.slice(b.offset, b.offset + b.length);
		return b.dtype === 'int32' ? new Int32Array(s) : new Float32Array(s);
	};
	const ids = blob('ids') as Int32Array;
	const narX = blob('nar_x') as Float32Array;
	const narT = blob('nar_t') as Float32Array;
	const b = await backend(models);
	const times: Record<string, number> = {};
	let t0 = performance.now();
	await b.loadAR(model, weights);
	times.loadAR = performance.now() - t0;
	const rows: unknown[] = [];
	const T = narX.length / 2 / 64;
	let narLoaded = false;
	for (let i = 0; i < meta.scenario.length; i++) {
		const o = meta.scenario[i];
		let out: Float32Array | null = null;
		let kind = o.op;
		t0 = performance.now();
		if (o.op === 'configure') await b.kvConfigure(o.sets as number, o.rows as number);
		else if (o.op === 'trim') b.kvTrim(o.set as number, o.len as number);
		else if (o.op === 'copy') await b.kvCopy(o.src as number, o.dst as number);
		else if (o.op === 'forward') {
			const { row0, rows: n } = PHASES[o.phase as 'abc' | 'semantic'];
			const start = o.start as number,
				end = o.end as number;
			if (b.kvLength(o.set as number) !== start)
				throw new Error(`op ${i}: length ${b.kvLength(o.set as number)} != ${start}`);
			out = await b.arForward(o.set as number, ids.slice(start, end), row0, n);
			kind = start === 0 ? 'prefill' : end - start === 1 ? 'decode' : 'continuation';
		} else if (o.op === 'batch') {
			const { row0, rows: n } = PHASES[o.phase as 'abc' | 'semantic'];
			const pos = o.pos as number[];
			out = await b.arForwardBatch(
				Int32Array.from(pos, (p) => ids[p]),
				Int32Array.from(o.sets as number[]),
				row0,
				n
			);
		} else if (o.op === 'nar') {
			if (!narLoaded) {
				await b.unloadAR();
				const t1 = performance.now();
				await b.loadNAR(model, weights);
				times.loadNAR = performance.now() - t1;
				narLoaded = true;
				t0 = performance.now();
			}
			const e = o.eval as number;
			out = await b.narVelocity(
				narX.subarray(e * T * 64, (e + 1) * T * 64),
				T,
				o.arLen as number,
				o.set as number,
				narT[e]
			);
		}
		const ms = performance.now() - t0;
		if (out) {
			const ref = blob(`ref.op${i}`) as Float32Array;
			const cpu = blob(`cpu.op${i}`) as Float32Array;
			const per = o.op === 'batch' ? (o.sets as number[]).length : 1;
			const n = ref.length / per;
			for (let j = 0; j < per; j++) {
				const g = out.subarray(j * n, (j + 1) * n);
				rows.push({
					op: i,
					kind,
					what:
						o.op === 'batch'
							? `set ${(o.sets as number[])[j]} @${(o.pos as number[])[j]}`
							: JSON.stringify(o),
					ms,
					vsRef: stats(g, ref.subarray(j * n, (j + 1) * n)),
					vsCpu: stats(g, cpu.subarray(j * n, (j + 1) * n))
				});
			}
		}
	}
	await b.dispose();
	return { times, rows };
}

/** Decode with an AR prefix of `prefix` tokens, then NAR evals at several T. */
export async function bench(
	models: string,
	model: ModelFamily,
	weights: string,
	opts: {
		prefill?: number;
		decodeSteps?: number;
		narT?: number[];
		narPrefix?: number;
		narReps?: number;
		decoder?: DecoderId;
		vaeFrames?: number;
		skipAR?: boolean;
		skipNAR?: boolean;
	} = {}
) {
	const res: Record<string, unknown> = {};
	const b = await backend(models);
	res.limits = lastLimits;
	const P = opts.prefill ?? 1500;
	const steps = opts.decodeSteps ?? 32;
	const rnd = (n: number, lo: number, span: number) =>
		Int32Array.from({ length: n }, (_, i) => lo + ((i * 7919 + 13) % span));
	const sem = PHASES.semantic;
	let t0 = performance.now();
	if (!opts.skipAR || !opts.skipNAR) {
		await b.loadAR(model, weights);
		res.loadARms = performance.now() - t0;
	}
	const narPrefix = opts.narPrefix ?? 1500;
	const narT = opts.narT ?? [250, 1500, 4500];
	if (!opts.skipAR) {
		// prefill: twice, the faster kept (other GPU work on the machine adds noise)
		await b.kvConfigure(3, Math.ceil((P + steps + 8) / 256) * 256);
		const prompt = rnd(P, 0, 150000);
		await b.arForward(0, prompt.slice(0, 64), sem.row0, sem.rows); // warm-up
		const prefills: number[] = [];
		for (let r = 0; r < 2; r++) {
			b.kvTrim(0, 0);
			t0 = performance.now();
			await b.arForward(0, prompt, sem.row0, sem.rows);
			prefills.push(performance.now() - t0);
		}
		const prefillMs = Math.min(...prefills);
		res.prefill = { tokens: P, ms: prefills, tokPerS: (P / prefillMs) * 1000 };
		await b.kvCopy(0, 1);
		await b.kvCopy(0, 2);
		// decode, 1 set (set 0) and 3 sets: per-step times, median and best window of 8 steps
		for (const n of [1, 3]) {
			const sets = Int32Array.from({ length: n }, (_, i) => i);
			const tok = new Int32Array(n).fill(sem.row0 + 1 + 5);
			await b.arForwardBatch(tok, sets, sem.row0, sem.rows); // warm-up
			const per: number[] = [];
			for (let s = 0; s < steps; s++) {
				tok.fill(sem.row0 + 1 + ((s * 31) % 30000));
				const t1 = performance.now();
				await b.arForwardBatch(tok, sets, sem.row0, sem.rows);
				per.push(performance.now() - t1);
			}
			const sorted = [...per].sort((a, c) => a - c);
			let best = Infinity;
			for (let a = 0; a + 8 <= per.length; a++) {
				best = Math.min(best, per.slice(a, a + 8).reduce((x, y) => x + y, 0) / 8);
			}
			res[`decode${n}`] = {
				medianMs: sorted[sorted.length >> 1],
				meanMs: per.reduce((x, y) => x + y, 0) / per.length,
				bestWindowOf8Ms: best,
				steps,
				context: P
			};
			for (let s = 0; s < 3; s++) b.kvTrim(s, P);
		}
	}
	if (!opts.skipNAR) {
		// the NAR reads a prefix of narPrefix rows: fill set 0 (any tokens) then swap towers
		await b.kvConfigure(1, Math.ceil((narPrefix + 8) / 256) * 256);
		b.kvTrim(0, 0);
		await b.arForward(0, rnd(narPrefix, 151853, 32768), sem.row0, sem.rows);
		await b.unloadAR();
		t0 = performance.now();
		await b.loadNAR(model, weights);
		res.loadNARms = performance.now() - t0;
		const nar: Record<string, unknown> = {};
		for (const T of narT) {
			const x = Float32Array.from({ length: T * 64 }, (_, i) => Math.sin(i * 0.37));
			const v = await b.narVelocity(x, T, narPrefix, 0, 0.5); // warm-up (and shape upload)
			const rms = Math.sqrt(v.reduce((a, y) => a + y * y, 0) / v.length);
			const reps = opts.narReps ?? 2;
			t0 = performance.now();
			for (let r = 0; r < reps; r++) await b.narVelocity(x, T, narPrefix, 0, 0.5 - r * 0.01);
			nar[T] = {
				msPerEval: reps ? (performance.now() - t0) / reps : null,
				prefix: narPrefix,
				frames: v.length / 64,
				finite: v.every(Number.isFinite),
				rms
			};
		}
		res.nar = nar;
		await b.unloadNAR();
	}
	await b.kvFree();
	if (opts.decoder) {
		t0 = performance.now();
		await b.loadVAE(opts.decoder);
		res.loadVAEms = performance.now() - t0;
		const F = opts.vaeFrames ?? 1500;
		const z = Float32Array.from({ length: F * 64 }, (_, i) => 0.5 * Math.sin(i * 0.013));
		await b.vaeDecode(z.subarray(0, 64 * 64), 64);
		t0 = performance.now();
		await b.vaeDecode(z, F);
		const ms = performance.now() - t0;
		res.vae = { frames: F, ms, secondsPerMinute: ms / 1000 / (F / 25 / 60) };
	}
	await b.dispose();
	return res;
}

/** Decode the latents of tools/onnx/validate_vae.py --browser-case and compare with PyTorch. */
export async function runVae(models: string, caseBase: string, decoder: DecoderId, core = 48) {
	const meta = (await (await fetch(`${caseBase}.json`)).json()) as {
		frames: number;
		blobs: Record<string, BlobInfo>;
	};
	const bin = await (await fetch(`${caseBase}.bin`)).arrayBuffer();
	const blob = (k: string) =>
		new Float32Array(bin.slice(meta.blobs[k].offset, meta.blobs[k].offset + meta.blobs[k].length));
	const z = blob('latents_tm');
	const want = blob('audio'); // [2, L]
	const b = await backend(models);
	await b.loadVAE(decoder);
	(globalThis as { __onnxVaeCore?: number }).__onnxVaeCore = core;
	const t0 = performance.now();
	const got = await b.vaeDecode(z, meta.frames);
	const ms = performance.now() - t0;
	delete (globalThis as { __onnxVaeCore?: number }).__onnxVaeCore;
	await b.dispose();
	const L = want.length / 2;
	const total = meta.frames * 1920;
	const g = new Float32Array(2 * L);
	for (let c = 0; c < 2; c++) g.set(got.subarray(c * total, c * total + L), c * L);
	return { frames: meta.frames, core, ms, vsTorch: stats(g, want) };
}
