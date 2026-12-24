// Runs a candidate on the parity cases and compares every output with the reference's.
//
//   bun blood/parity/parity.ts [--quick] [--only NAMES] [--candidate CMD] [--fast-math]
//                              [--timeout SECONDS] [--keep] [--verbose] [--list]

import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { candidate, CANDIDATE_CWD } from './lib/candidate.ts';
import { missingModels, select, type Case } from './lib/cases.ts';
import {
	compareFiles,
	compareSongLoosely,
	compareWithin,
	compareDecodes,
	type Verdict
} from './lib/compare.ts';
import { CACHE, main, UserError } from './lib/config.ts';
import { toArgv } from './lib/contract.ts';
import { float32Decode, golden, goldenDir, outputsFor } from './lib/goldens.ts';
import { incomplete, type Output } from './lib/outputs.ts';
import { howItEnded, run, tail } from './lib/process.ts';
import { timingsProblem, workDone, type Timings } from './lib/timings.ts';

interface Row {
	name: string;
	state: 'pass' | 'FAIL' | 'skip';
	seconds?: number;
	verdicts: Verdict[];
	/** Kept because something in it is wrong. */
	dir?: string;
}

const failed = (says: string, more?: string[]): Verdict => ({ file: '', ok: false, says, more });

/** The work each stage did has to be the reference's in both modes: fast mode is not less of it. */
function compareWork(want: Timings | undefined, path: string, fast: boolean): Verdict[] {
	if (!want) return [];
	const file = 'timings.json';
	let got: Timings;
	try {
		got = JSON.parse(readFileSync(path, 'utf8')) as Timings;
	} catch (e) {
		return [{ file, ok: false, says: (e as Error).message }];
	}
	const problem = timingsProblem(got);
	if (problem) return [{ file, ok: false, says: problem }];
	const [w, g] = [workDone(want), workDone(got)];
	const off = Object.keys(w)
		// Another draw makes a score and a song of another length.
		.filter((key) => !(fast && /tokens|frames/.test(key)))
		.filter((key) => w[key] !== g[key])
		.map((key) => `${g[key]} ${key}, should be ${w[key]}`);
	return [{ file, ok: !off.length, says: off.length ? off.join('; ') : 'the same work' }];
}

function compare(want: Output[], got: Output[], fast: boolean, isSong: boolean): Verdict[] {
	if (!fast) return want.map(({ kind, path }, i) => compareFiles(kind, path, got[i].path));
	if (isSong) return compareSongLoosely(want, got);
	return want.map(({ kind, path }, i) => {
		if (kind !== 'logits' && kind !== 'velocity' && kind !== 'latents')
			throw new Error(`a probe's ${kind}`);
		return compareWithin(kind, path, got[i].path);
	});
}

await main(async () => {
	const { values } = parseArgs({
		options: {
			quick: { type: 'boolean' },
			only: { type: 'string' },
			candidate: { type: 'string' },
			'fast-math': { type: 'boolean' },
			timeout: { type: 'string', default: '900' },
			keep: { type: 'boolean' },
			verbose: { type: 'boolean' },
			list: { type: 'boolean' }
		}
	});
	const cases = select(values);
	if (!cases.length) throw new UserError(`no case is called ${values.only ?? ''}`);
	if (values.list) {
		for (const c of cases)
			console.log(`${c.name.padEnd(28)} ${c.quick ? 'quick' : 'full '}  ${c.why}`);
		return 0;
	}
	const fast = values['fast-math'] ?? false;
	const under = candidate(values.candidate);
	const runs = join(
		CACHE,
		'runs',
		`${new Date().toISOString().replace(/[:.]/g, '-')}-${process.pid}`
	);
	const color = process.stdout.isTTY
		? (code: number, s: string) => `\x1b[${code}m${s}\x1b[0m`
		: (_: number, s: string) => s;

	const check = async (c: Case): Promise<Row> => {
		const missing = missingModels(c);
		if (missing.length) {
			return { name: c.name, state: 'skip', verdicts: [failed(`no ${missing.join(', ')}`)] };
		}
		const want = await golden(c);
		const dir = join(runs, c.name);
		mkdirSync(dir, { recursive: true });
		const { invocation } = c.plan((name) => join(dir, name));
		const command = [...under.command, ...toArgv({ ...invocation, fastMath: fast })];
		const ran = await run(command, {
			env: under.env,
			cwd: CANDIDATE_CWD,
			echo: values.verbose,
			timeoutMs: 1000 * Number(values.timeout)
		});
		const row = (verdicts: Verdict[]): Row => {
			const ok = verdicts.every((v) => v.ok);
			const state = ok ? 'pass' : 'FAIL';
			if (ok && !values.keep) rmSync(dir, { recursive: true });
			return {
				name: c.name,
				state,
				seconds: ran.wallMs / 1000,
				verdicts,
				dir: existsSync(dir) ? dir : undefined
			};
		};
		if (c.refused) {
			const wrote = invocation.command === 'generate' && existsSync(invocation.out);
			if (ran.code === 0) return row([failed('accepted a request the reference refuses')]);
			if (ran.signal || ran.timedOut) return row([failed(howItEnded(ran), [tail(ran)])]);
			if (wrote) return row([failed('refused the request, but left a song')]);
			if (!ran.stderr.some((l) => l.text.includes(c.refused as string))) {
				return row([failed(`refused the request without saying "${c.refused}"`, [tail(ran)])]);
			}
			return row([{ file: '', ok: true, says: 'refused, as it should be' }]);
		}
		if (ran.code !== 0) return row([failed(`the candidate ${howItEnded(ran)}`, [tail(ran)])]);
		const got = outputsFor(invocation);
		const hole = incomplete(got.map((o) => ({ ...o, bytes: undefined })));
		if (hole) return row([failed(hole)]);
		const verdicts =
			fast && invocation.command === 'probe vae'
				? [compareDecodes(await float32Decode(c), want.outputs[0].path, got[0].path)]
				: compare(want.outputs, got, fast, invocation.command === 'generate');
		if (invocation.command === 'generate' && invocation.timings) {
			verdicts.push(...compareWork(want.timings, invocation.timings, fast));
		}
		return row(verdicts);
	};

	console.log(`Candidate  ${under.name}`);
	console.log(
		`Mode       ${fast ? 'fast math: within the tolerances of docs/PORT.md' : 'exact: every byte'}\n`
	);
	const rows: Row[] = [];
	const width = Math.max(...cases.map((c) => c.name.length));
	for (const c of cases) {
		const r = await check(c);
		rows.push(r);
		const mark =
			r.state === 'pass'
				? color(32, 'pass')
				: r.state === 'skip'
					? color(33, 'skip')
					: color(31, 'FAIL');
		const bad = r.verdicts.filter((v) => !v.ok);
		const same = r.verdicts.filter((v) => v.says === 'identical').length;
		const rest = r.verdicts
			.filter((v) => v.says !== 'identical' && v.says !== 'the same work')
			.map((v) => `${v.file} ${v.info ? `(${v.says})` : v.says}`.trim());
		const good = [...(same ? [`${same} file${same > 1 ? 's' : ''} identical`] : []), ...rest];
		const says =
			r.state === 'skip'
				? bad[0].says
				: bad.length
					? `${bad.length} of ${r.verdicts.length} checks`
					: good.join('; ');
		const seconds = r.seconds === undefined ? '' : `${r.seconds.toFixed(1)} s`;
		console.log(`${mark}  ${c.name.padEnd(width)}  ${seconds.padStart(7)}  ${says}`);
		if (r.state !== 'FAIL') continue;
		// Each stage feeds the next, so the first bad file is the one to look at: the rest get a line.
		for (const [i, v] of bad.entries()) {
			console.log(`      ${v.file ? `${v.file}: ` : ''}${v.says}`);
			if (i === 0 || values.verbose)
				for (const m of v.more ?? []) if (m) console.log(`        ${m}`);
		}
		console.log(`      case: ${c.why}`);
		console.log(`      reference: ${goldenDir(c)}\n      candidate: ${r.dir ?? ''}`);
	}
	const count = (state: Row['state']) => rows.filter((r) => r.state === state).length;
	const skipped = count('skip');
	console.log(
		`\n${count('pass')} passed, ${count('FAIL')} failed` +
			(skipped ? `, ${skipped} skipped (no model files)` : '')
	);
	if (!count('pass') && !count('FAIL')) {
		console.log('Nothing was compared.');
		return 1;
	}
	if (!count('FAIL') && existsSync(runs) && !values.keep) rmSync(runs, { recursive: true });
	return count('FAIL') ? 1 : 0;
});
