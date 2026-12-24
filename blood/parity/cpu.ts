// Proves that blood/core is exact: everything of a song that is not a forward pass, against the C++
// engine's own code. No GPU, and no weights: a model file is only read for its vocabulary.
//
//   bun blood/parity/cpu.ts [--quick] [--only PARTS] [--jobs N]
//   bun blood/parity/cpu.ts --mistake NAME     with a small mistake in blood/core: has to fail
//   bun blood/parity/cpu.ts --self-test        with each of the mistakes in turn: all have to be caught
//   bun blood/parity/cpu.ts --list             the mistakes
//
// cpu/reference holds the programs that call the engine's source, cpu/exact the one that calls
// blood/core. Both make their cases from the same numbers and files, and write the same text. The
// differences that are meant are in cpu/parts.ts, with their reasons: any other fails the run.

import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { buildCandidate, buildReferencePrograms, WORK } from './cpu/build.ts';
import { makeParts, MISTAKES, type Part } from './cpu/parts.ts';
import { compareRecords, parseRecords, type Comparison, type Records } from './cpu/records.ts';
import { main, UserError } from './lib/config.ts';
import { howItEnded, run, tail } from './lib/process.ts';
import { cleanEnv } from './lib/reference.ts';

/** Runs jobs, at most `size` at once, the first come first. */
class Pool {
	private running = 0;
	private readonly waiting: (() => void)[] = [];
	constructor(private readonly size: number) {}

	async do<T>(job: () => Promise<T>): Promise<T> {
		if (this.running >= this.size) await new Promise<void>((go) => this.waiting.push(go));
		else this.running++;
		try {
			return await job();
		} finally {
			// The place goes to the next in line
			const next = this.waiting.shift();
			if (next) next();
			else this.running--;
		}
	}
}

interface Side {
	records: Records;
	/** Added up over its processes. */
	seconds: number;
}

interface Row {
	part: Part;
	/** Process time of both sides, most of it spent on making the cases: it says nothing of speed. */
	seconds?: number;
	result?: Comparison;
	/** Why there is nothing to compare. */
	broken?: string;
	/** It is broken because the Blood side did not run to its end. */
	crashed?: boolean;
}

/** A program that did not run to its end. */
class Crash extends Error {
	constructor(
		readonly side: 'reference' | 'candidate',
		message: string
	) {
		super(message);
	}
}

/** Runs every part on both sides. `references` keeps the reference's results for the next call. */
async function compareParts(
	parts: Part[],
	pool: Pool,
	reference: (name: string) => string,
	candidate: string,
	references = new Map<string, Promise<Side>>()
): Promise<Row[]> {
	const out = mkdtempSync(join(OUT, 'run-'));

	const side = async (
		of: 'reference' | 'candidate',
		name: string,
		command: string[],
		args: string[],
		shards: number
	) => {
		const label = `${of}-${name.replace(/\W+/g, '-')}`;
		const files = Array.from({ length: shards }, (_, i) => join(out, `${label}-${i}`));
		const ran = await Promise.all(
			files.map((file, i) =>
				pool.do(() =>
					run([...command, file, String(i), String(shards), ...args], { env: cleanEnv() })
				)
			)
		);
		const bad = ran.find((r) => r.code !== 0);
		if (bad) throw new Crash(of, `The ${of} ${howItEnded(bad)}\n${tail(bad)}`);
		return {
			records: parseRecords(files),
			seconds: ran.reduce((sum, r) => sum + r.wallMs, 0) / 1000
		};
	};

	const referenceSide = ({ reference: from, shards }: Part): Promise<Side> => {
		if ('records' in from) return Promise.resolve({ records: from.records(), seconds: 0 });
		const key = JSON.stringify(from);
		let running = references.get(key);
		if (!running) {
			running = side('reference', from.program, [reference(from.program)], from.args, shards);
			references.set(key, running);
		}
		return running;
	};

	const compare = async (part: Part): Promise<Row> => {
		if (part.skip) return { part };
		try {
			const [want, got] = await Promise.all([
				referenceSide(part),
				side(
					'candidate',
					part.name,
					[candidate, part.candidate.part],
					part.candidate.args,
					part.shards
				)
			]);
			const seen = (records: Records): Records =>
				new Map(
					[...records]
						.filter(([name]) => part.only?.(name) ?? true)
						.map(([name, result]) => [name, part.view?.(result) ?? result])
				);
			return {
				part,
				seconds: want.seconds + got.seconds,
				result: compareRecords(
					seen(want.records),
					seen(got.records),
					part.accepted ?? [],
					part.inputs
				)
			};
		} catch (e) {
			const crashed = e instanceof Crash && e.side === 'candidate';
			return { part, broken: (e as Error).message, crashed };
		}
	};

	return Promise.all(parts.map(compare));
}

/** What the programs write, for as long as this runs. */
const OUT = join(WORK, `out-${process.pid}`);

const failed = ({ part, result, broken }: Row) =>
	!part.skip && (broken !== undefined || !result || result.differences.length > 0);

function print(rows: Row[]) {
	const table = rows.map((row) => {
		const { part, result } = row;
		const accepted = result ? [...result.accepted.values()].reduce((a, b) => a + b, 0) : 0;
		return [
			part.skip ? 'skip' : failed(row) ? 'FAIL' : 'pass',
			part.name,
			result ? String(result.cases) : '',
			result ? String(result.equal) : '',
			result ? String(accepted || '') : '',
			result ? String(result.differences.length || '') : '',
			row.seconds === undefined ? '' : `${row.seconds.toFixed(1)} s`,
			part.skip ?? (row.broken !== undefined ? 'did not run to its end' : part.what)
		];
	});
	const head = ['', 'part', 'cases', 'equal', 'accepted', 'different', 'both sides', 'compared'];
	const widths = head.map((h, i) => Math.max(h.length, ...table.map((cells) => cells[i].length)));
	for (const cells of [head, ...table]) {
		const line = cells.map((c, i) =>
			i > 1 && i < 7 ? c.padStart(widths[i]) : c.padEnd(widths[i])
		);
		console.log(line.join('  ').trimEnd());
	}

	// One line for each reason, with the cases it is given for
	const reasons = new Map<string, string[]>();
	for (const { part, result } of rows) {
		for (const [{ of, why }, count] of result?.accepted ?? []) {
			const key = `${part.name}: ${why}`;
			const cases = typeof of === 'string' ? of : `${count} ${count === 1 ? 'case' : 'cases'}`;
			reasons.set(key, [...(reasons.get(key) ?? []), cases]);
		}
	}
	if (reasons.size) console.log('\nAccepted differences (cpu/parts.ts):');
	for (const [reason, cases] of reasons) console.log(`  ${reason}\n    ${cases.join(', ')}`);
	for (const row of rows.filter(failed)) {
		console.log(`\n${row.part.name}:`);
		if (row.broken) console.log(row.broken.replace(/^/gm, '  '));
		const { differences = [], cases = 0 } = row.result ?? {};
		if (differences.length)
			console.log(`  ${differences.length} of ${cases} cases differ. The first:`);
		for (const d of differences.slice(0, 3)) {
			console.log(`  case ${d.case}${d.note ? `: ${d.note}` : ''}`);
			for (const line of d.at) console.log(`    ${line}`);
		}
	}
}

process.on('exit', () => {
	for (const dir of [OUT, join(WORK, 'mistakes')]) rmSync(dir, { recursive: true, force: true });
});

await main(async () => {
	const started = performance.now();
	mkdirSync(OUT, { recursive: true });
	const { values } = parseArgs({
		options: {
			quick: { type: 'boolean' },
			only: { type: 'string' },
			jobs: { type: 'string' },
			list: { type: 'boolean' },
			mistake: { type: 'string' },
			'self-test': { type: 'boolean' }
		}
	});
	if (values.list) {
		for (const m of MISTAKES) console.log(`mistake  ${m.name.padEnd(18)} ${m.part}: ${m.file}`);
		return 0;
	}
	const jobs = Number(values.jobs ?? Math.max(2, availableParallelism() - 2));
	if (!(jobs >= 1)) throw new UserError('--jobs takes a number');
	const mistake = MISTAKES.find((m) => m.name === values.mistake);
	if (values.mistake && !mistake) {
		throw new UserError(
			`no mistake is called ${values.mistake}: ${MISTAKES.map((m) => m.name).join(', ')}`
		);
	}
	const selfTest = values['self-test'] ?? false;
	const quick = (values.quick ?? false) || selfTest;
	const pool = new Pool(jobs);
	const elapsed = () => ((performance.now() - started) / 1000).toFixed(1);

	const [reference, candidate] = await Promise.all([
		buildReferencePrograms(),
		selfTest ? undefined : buildCandidate(mistake)
	]);
	const all = await makeParts(quick, reference);
	const wanted = values.only?.split(',').map((s) => s.trim());
	const parts = all.filter((p) => !wanted || wanted.some((w) => p.name.startsWith(w)));
	if (!parts.length) {
		throw new UserError(`no part is called ${values.only}: ${all.map((p) => p.name).join('; ')}`);
	}
	console.log(
		`Built, and the inputs written, after ${elapsed()} s. Comparing with ${jobs} processes.\n`
	);

	if (candidate) {
		const rows = await compareParts(parts, pool, reference, candidate);
		print(rows);
		const bad = rows.filter(failed).length;
		const compared = rows.filter((r) => !r.part.skip).length;
		if (!compared) {
			console.log('\nNothing was compared.');
			return 1;
		}
		console.log(
			`\n${bad ? `${bad} of ${compared} parts FAILED` : `All ${compared} parts agree`}, ` +
				`${elapsed()} s${mistake ? ` (with the mistake "${mistake.name}" in ${mistake.file})` : ''}`
		);
		return bad ? 1 : 0;
	}

	// Each mistake is looked for where it belongs, with the reference's results of the first look
	const references = new Map<string, Promise<Side>>();
	const checks = MISTAKES.map(async (m) => {
		// The compiler uses several cores itself
		const program = await pool.do(() => buildCandidate(m));
		const its = all.filter((p) => p.name === m.part);
		if (!its.length || its[0].skip) return { m, says: `its part "${m.part}" can't run`, ok: false };
		const [row] = await compareParts(its, pool, reference, program, references);
		const n = row.result?.differences.length ?? 0;
		const says = n
			? `caught: ${n} of ${row.result?.cases} cases differ`
			: row.crashed
				? `caught: ${row.broken?.split('\n').slice(0, 2).join(' ').replace(/\s+/g, ' ')}`
				: (row.broken ?? 'NOT CAUGHT');
		return { m, ok: n > 0 || row.crashed === true, says };
	});
	const results = await Promise.all(checks);
	for (const { m, ok, says } of results) {
		console.log(`${ok ? 'pass' : 'FAIL'}  ${m.name.padEnd(18)} ${m.part.padEnd(15)} ${says}`);
	}
	const missed = results.filter((r) => !r.ok).length;
	console.log(`\n${results.length - missed} of ${results.length} mistakes caught, ${elapsed()} s`);
	return missed ? 1 : 0;
});
