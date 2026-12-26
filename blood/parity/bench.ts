// Times the reference and a candidate on the same songs, in turns, and compares with a baseline.
// Times need a machine that does nothing else, so without one it neither saves nor compares. The
// counts of GPU work (--work) are the same on a busy machine.
//
//   bun blood/parity/bench.ts [--only NAMES] [--runs N] [--candidate CMD | --candidate none]
//                             [--fast-math] [--save NAME] [--compare NAME] [--no-reference]
//                             [--wait SECONDS] [--allow-busy] [--work] [--list]

import {
	createReadStream,
	existsSync,
	mkdirSync,
	readFileSync,
	rmSync,
	statSync,
	writeFileSync
} from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import {
	BENCH,
	judge,
	median,
	metrics,
	type Baseline,
	type BenchCase,
	type CaseResult,
	type Sample
} from './lib/bench.ts';
import { candidate, CANDIDATE_CWD, type Candidate } from './lib/candidate.ts';
import {
	BASELINES,
	CACHE,
	DEFAULT_CANDIDATE,
	main,
	missingFiles,
	MODELS,
	UserError,
	type ModelId
} from './lib/config.ts';
import { toArgv, type Invocation } from './lib/contract.ts';
import { outputsFor } from './lib/goldens.ts';
import { checkIdle, LIMIT, RunWatch, waitUntilIdle, type IdleCheck } from './lib/idle.ts';
import { sha256, store } from './lib/inputs.ts';
import { describe, LINUX, machine, pct } from './lib/machine.ts';
import { incomplete } from './lib/outputs.ts';
import { howItEnded, run, tail } from './lib/process.ts';
import { referenceCommit, runReference } from './lib/reference.ts';
import { timingsProblem, workDone, type Timings } from './lib/timings.ts';
import { measureWork, UNITS, type Count, type Work } from './lib/work.ts';

const SCRATCH = join(CACHE, 'bench', `${process.pid}`);
const baselineFile = (name: string) => join(BASELINES, `${name}.json`);

/** Reads a file once, so that no run pays for the disk. */
async function warm(path: string) {
	for await (const chunk of createReadStream(path, { highWaterMark: 1 << 24 })) void chunk;
}

async function sample(c: BenchCase, under: Candidate | undefined, fast: boolean): Promise<Sample> {
	mkdirSync(SCRATCH, { recursive: true });
	const model = MODELS[c.model];
	const invocation: Invocation = {
		command: 'generate',
		model: model.backbone,
		vae: model.vae,
		request: store(`bench-${c.name}.json`, JSON.stringify(c.request, null, '\t') + '\n').path,
		out: join(SCRATCH, 'song.wav'),
		tokens: join(SCRATCH, 'tokens.csv'),
		latent: join(SCRATCH, 'latents.f32'),
		score: join(SCRATCH, 'score.abc'),
		timings: join(SCRATCH, 'timings.json'),
		fastMath: under ? fast : false
	};
	const watch = new RunWatch();
	try {
		const onStart = (pid: number) => (watch.ours = pid);
		if (!under) {
			const { ran, ok, note, timings } = await runReference(invocation, { onStart });
			if (!ok || !timings) throw new UserError(`${c.name}: the reference failed: ${note ?? ''}`);
			return { wall_ms: ran.wallMs, timings, meanwhile: watch.stop() };
		}
		const command = [...under.command, ...toArgv(invocation)];
		const ran = await run(command, { env: under.env, cwd: CANDIDATE_CWD, onStart });
		const meanwhile = watch.stop();
		if (ran.code !== 0) {
			throw new UserError(`${c.name}: the candidate ${howItEnded(ran)}\n${tail(ran)}`);
		}
		const hole = incomplete(outputsFor(invocation));
		if (hole) throw new UserError(`${c.name}: ${hole}`);
		const file = join(SCRATCH, 'timings.json');
		if (!existsSync(file)) throw new UserError(`${c.name}: the candidate wrote no --timings`);
		const timings = JSON.parse(readFileSync(file, 'utf8')) as Timings;
		const problem = timingsProblem(timings);
		if (problem) throw new UserError(`${c.name}: the candidate's timings: ${problem}`);
		return { wall_ms: ran.wallMs, timings, meanwhile };
	} finally {
		watch.stop();
		rmSync(SCRATCH, { recursive: true, force: true });
	}
}

const decimals = (unit: 'ms' | 's', ms: number) =>
	unit === 's' ? (ms / 1000).toFixed(2) : ms.toFixed(ms < 100 ? 2 : 0);

function spread(unit: 'ms' | 's', xs: number[]): string {
	const middle = decimals(unit, median(xs));
	if (xs.length < 2) return `${middle} ${unit}`;
	return `${middle} ${unit} (${decimals(unit, Math.min(...xs))}–${decimals(unit, Math.max(...xs))})`;
}

const times = (from: number, to: number) => `${(from / to).toFixed(2)}×`;

function table(rows: string[][]) {
	const widths = rows[0].map((_, i) => Math.max(...rows.map((r) => r[i].length)));
	for (const [n, row] of rows.entries()) {
		const cells = row.map((cell, i) => (i ? cell.padStart(widths[i]) : cell.padEnd(widths[i])));
		console.log(`  ${cells.join('   ')}`.trimEnd());
		if (n === 0) console.log(`  ${widths.map((w) => '-'.repeat(w)).join('   ')}`);
	}
}

/** `old`: the same case of a baseline, if the two may be compared. */
function report(c: BenchCase, now: CaseResult, old: CaseResult | undefined) {
	const { reference, candidate: under } = now;
	const work = workDone((reference[0] ?? under[0]).timings);
	const runs = [
		reference.length ? `reference ${reference.length}×` : '',
		under.length ? `candidate ${under.length}×` : ''
	].filter(Boolean);
	console.log(
		`\n${c.name}: ${c.seconds} s on ${MODELS[c.model].title}; ${work['score tokens']} score tokens, ` +
			`${work['music tokens']} music tokens, ${work.evaluations} evaluations. Runs: ${runs.join(', ')}`
	);
	const header = [''];
	if (reference.length) header.push('reference');
	if (under.length) header.push('candidate');
	if (reference.length && under.length) header.push('faster');
	if (old && reference.length) header.push('reference then');
	if (old && under.length) header.push('candidate then', 'faster than then');
	const rows = [header];
	for (const m of metrics(c)) {
		const values = (samples: Sample[] | undefined) =>
			(samples ?? []).map((s) => m.of(s)).filter((x) => x !== undefined);
		const [r, u] = [values(reference), values(under)];
		if (!r.length && !u.length) continue;
		const row = [`${m.name}${m.projected ? ' (projected)' : ''}`];
		const cell = (xs: number[]) => (xs.length ? spread(m.unit, xs) : '');
		const ratio = (a: number[], b: number[]) =>
			a.length && b.length ? times(median(a), median(b)) : '';
		if (reference.length) row.push(cell(r));
		if (under.length) row.push(cell(u));
		if (reference.length && under.length) row.push(ratio(r, u));
		if (old && reference.length) row.push(cell(values(old.reference)));
		if (old && under.length) {
			const then = values(old.candidate);
			row.push(cell(then), ratio(then, u));
		}
		rows.push(row);
	}
	table(rows);
	for (const [name, samples] of [
		['reference', reference],
		['candidate', under]
	] as const) {
		const clocks = samples.map((s) => s.meanwhile.clock).filter((x) => x !== undefined);
		if (!clocks.length) continue;
		const digits = LINUX ? 0 : 1;
		const each = clocks.map((x) => `${x.mean.toFixed(digits)} (least ${x.least.toFixed(digits)})`);
		const what = LINUX ? 'Clock of the GPU in MHz' : 'Clock state of the GPU';
		console.log(`  ${what}, ${name}: ${each.join(', ')}`);
	}
	if (now.valid) return;
	console.log('  ! These times are not valid: the machine was busy.');
	for (const problem of now.problems) console.log(`    ${problem}`);
}

function reportWork(
	model: ModelId,
	now: { reference?: Work; candidate?: Work },
	old: { reference?: Work; candidate?: Work } | undefined
) {
	console.log(`\nWork for the GPU, ${MODELS[model].title}: dispatches / barriers / encoders`);
	const columns: [string, Work | undefined][] = [
		['reference', now.reference],
		['candidate', now.candidate],
		['candidate then', now.candidate && old?.candidate]
	];
	const shown = columns.filter(([, work]) => work);
	const show = (n: number) => String(Math.round(n * 100) / 100);
	const cell = (x: Count | undefined) =>
		x ? `${show(x.dispatches)} / ${show(x.barriers)} / ${show(x.encoders)}` : '?';
	table([
		['', ...shown.map(([name]) => name)],
		...UNITS.map(([unit, title]) => [title, ...shown.map(([, work]) => cell(work?.[unit]))])
	]);
	for (const [name, work] of shown) if (work?.missing) console.log(`  ! ${name}: ${work.missing}`);
}

function readBaseline(name: string): Baseline {
	const file = baselineFile(name);
	if (!existsSync(file)) throw new UserError(`there is no baseline ${file}`);
	const before = JSON.parse(readFileSync(file, 'utf8')) as Baseline;
	if (before.machine !== describe(machine())) {
		console.log(`! ${name} was measured on another machine: ${before.machine}`);
	}
	if (before.reference !== referenceCommit()) {
		console.log(`! ${name} was measured with another reference: ${before.reference}`);
	}
	return before;
}

await main(async () => {
	const { values } = parseArgs({
		options: {
			only: { type: 'string' },
			runs: { type: 'string' },
			candidate: { type: 'string' },
			'fast-math': { type: 'boolean' },
			save: { type: 'string' },
			compare: { type: 'string' },
			'no-reference': { type: 'boolean' },
			wait: { type: 'string', default: '120' },
			'allow-busy': { type: 'boolean' },
			work: { type: 'boolean' },
			list: { type: 'boolean' }
		}
	});
	const wanted = values.only?.split(',').filter(Boolean);
	const chosen = BENCH.filter((c) => !wanted || wanted.some((w) => c.name.includes(w)));
	if (!chosen.length) throw new UserError(`no benchmark is called ${values.only ?? ''}`);
	if (values.list) {
		for (const c of chosen) console.log(`${c.name.padEnd(10)} ${c.steps} steps, ${c.runs} runs`);
		return 0;
	}
	for (const name of [values.save, values.compare]) {
		if (name && !/^[\w.-]+$/.test(name)) throw new UserError(`"${name}" cannot be a file name`);
	}
	if (values.work && values.save) throw new UserError('--work measures no times: nothing to save');
	const before = values.compare ? readBaseline(values.compare) : undefined;
	let under: Candidate | undefined;
	if (!values.candidate && !existsSync(DEFAULT_CANDIDATE)) {
		console.log(`There is no ${DEFAULT_CANDIDATE} yet: the reference alone.`);
	} else if (values.candidate !== 'none') under = candidate(values.candidate);
	const withReference = !values['no-reference'];
	if (!withReference && !under) throw new UserError('nothing to measure');
	const fast = values['fast-math'] ?? false;
	const allowBusy = values['allow-busy'] ?? false;
	const guarded = Boolean(values.save ?? values.compare) && !values.work && !allowBusy;
	const wait = 1000 * Number(values.wait);

	/** Looks at the machine before a run. Throws where a time taken now would be put to use. */
	const gate = async (): Promise<IdleCheck> => {
		const check = guarded ? await waitUntilIdle(wait) : await checkIdle();
		if (check.idle || !guarded) return check;
		throw new UserError(
			`The machine is busy, so times taken now would mean nothing: ${check.problems.join('; ')}.\n` +
				'Try again when it is quiet. --allow-busy measures anyway and marks the result as not ' +
				'valid; --work counts the work for the GPU instead, which other programs cannot change.'
		);
	};

	const cases = chosen.filter((c) => {
		const missing = missingFiles([MODELS[c.model].backbone, MODELS[c.model].vae]);
		if (missing.length) console.log(`${c.name}: skipped, no ${missing.join(', ')}`);
		return !missing.length;
	});
	console.log(`Machine    ${describe(machine())}`);
	console.log(`Reference  ${referenceCommit()}${withReference ? '' : ' (not run)'}`);
	if (under) console.log(`Candidate  ${under.name}${fast ? ' --fast-math' : ''}`);
	if (!values.work) {
		const c = await gate();
		console.log(
			`Idle       ${c.idle ? 'yes' : 'NO'}: GPU ${pct(c.utilization)} busy, load average ` +
				`${c.loadAverage.toFixed(1)}, ${c.power}`
		);
	}

	const program = under?.command[0];
	const isFile = program && existsSync(program) && statSync(program).isFile();
	const result: Baseline = {
		name: values.save ?? '',
		made: new Date().toISOString(),
		machine: describe(machine()),
		reference: referenceCommit(),
		candidate: under && {
			name: under.name,
			sha256: isFile ? sha256(readFileSync(program)) : undefined
		},
		fastMath: fast,
		allowBusy,
		limits: LIMIT,
		work: {},
		cases: {}
	};

	// Measuring a few songs again leaves the others in the file, if they are of the same two engines.
	if (values.save && existsSync(baselineFile(values.save))) {
		const there = readBaseline(values.save);
		const of = (b: Baseline) =>
			JSON.stringify([b.machine, b.reference, b.candidate, b.fastMath, b.allowBusy]);
		if (of(there) === of(result)) {
			result.cases = there.cases;
			result.work = there.work;
		} else console.log(`! ${values.save} was measured with something else: it is replaced`);
	}

	for (const model of new Set(cases.map((c) => c.model))) {
		process.stderr.write(`${model}: counting the work\n`);
		const work = {
			reference: withReference ? await measureWork(model, undefined, false, SCRATCH) : undefined,
			candidate: under ? await measureWork(model, under, fast, SCRATCH) : undefined
		};
		rmSync(SCRATCH, { recursive: true, force: true });
		result.work[model] = work;
		reportWork(model, work, before?.work[model]);
	}
	if (values.work) return 0;

	let refused = 0;
	let saved = 0;
	for (const c of cases) {
		await warm(MODELS[c.model].backbone);
		await warm(MODELS[c.model].vae);
		const checks: IdleCheck[] = [];
		const reference: Sample[] = [];
		const candidates: Sample[] = [];
		for (let i = 0; i < Number(values.runs ?? c.runs); i++) {
			// In turns, and each goes first half of the time: a laptop slows down as it warms up.
			const turns: ('reference' | 'candidate')[] = ['reference', 'candidate'];
			for (const turn of i % 2 ? turns.reverse() : turns) {
				if (turn === 'reference' ? !withReference : !under) continue;
				checks.push(await gate());
				process.stderr.write(`${c.name}: ${turn}, run ${i + 1}\n`);
				if (turn === 'reference') reference.push(await sample(c, undefined, false));
				else candidates.push(await sample(c, under, fast));
			}
		}
		checks.push(await checkIdle());
		const now: CaseResult = {
			...judge(checks, reference, candidates),
			checks,
			reference,
			candidate: candidates
		};
		const usable = now.valid || allowBusy;
		const old = before?.cases[c.name];
		const oldUsable = old && (old.valid || allowBusy);
		report(c, now, usable && oldUsable ? old : undefined);
		if (old && !oldUsable) {
			console.log(`  ! ${values.compare} was measured on a busy machine: not compared.`);
		}
		if (guarded && !usable) {
			refused++;
			console.log('  ! Neither saved nor compared.');
			continue;
		}
		result.cases[c.name] = now;
		if (values.save) {
			mkdirSync(BASELINES, { recursive: true });
			writeFileSync(baselineFile(values.save), JSON.stringify(result, null, '\t') + '\n');
			saved++;
		}
	}
	if (values.save && saved) console.log(`\nSaved ${saved} songs in ${baselineFile(values.save)}`);
	if (refused) console.log(`${refused} songs were disturbed: run them again with --only`);
	return refused ? 1 : 0;
});
