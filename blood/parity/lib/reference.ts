// The C++ engine: builds it out of tree, and runs its programs behind the candidate's contract.

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
	existsSync,
	mkdirSync,
	readFileSync,
	renameSync,
	rmSync,
	statSync,
	writeFileSync
} from 'node:fs';
import { join, resolve } from 'node:path';
import {
	CACHE,
	cleanEnv,
	REFERENCE_BUILD,
	REFERENCE_SOURCE,
	TRACED_BUILD,
	UserError,
	VENDOR
} from './config.ts';
import type { Invocation } from './contract.ts';
import { referenceGpu } from './machine.ts';
import { howItEnded, run, tail, type Ran } from './process.ts';
import { incomplete, outputsOf, sequences } from './outputs.ts';
import { parseReferenceLog, type Timings } from './timings.ts';
import { makeTracedGgml, PATCH_VERSION } from './trace-patch.ts';

const PROGRAMS = ['yue-synth', 'test-lm', 'test-nar', 'test-vae'] as const;
type Program = (typeof PROGRAMS)[number];

/** What CMake has to turn on for the GPU here: Metal comes by itself. */
const BACKEND: [string, ...string[]] =
	process.platform === 'darwin' ? ['GGML_BLAS'] : ['GGML_VULKAN'];

const git = (...args: string[]) =>
	execFileSync('git', ['-C', VENDOR, ...args], { encoding: 'utf8', maxBuffer: 1 << 28 }).trim();

/** The commit of the reference's source, with a hash of its changes when it has any. */
let commit: string | undefined;
export function referenceCommit(): string {
	if (commit) return commit;
	if (!existsSync(join(REFERENCE_SOURCE, 'CMakeLists.txt'))) {
		throw new UserError(`${VENDOR} is empty: git submodule update --init vendor/Ruach_Studio`);
	}
	commit = git('rev-parse', 'HEAD');
	const changes = git('diff', 'HEAD', '--', 'build');
	if (changes) commit += `+${createHash('sha256').update(changes).digest('hex').slice(0, 8)}`;
	return commit;
}

export function buildDir(traced: boolean): string {
	const given = traced ? TRACED_BUILD : REFERENCE_BUILD;
	return resolve(given ?? join(CACHE, traced ? 'build-traced' : 'build'));
}

const stampFile = (dir: string) => join(dir, 'parity-stamp.txt');
const stamp = (traced: boolean) =>
	referenceCommit() + (traced ? ` traced, patch ${PATCH_VERSION}` : '');

/** Why a build can't be used, or nothing. */
export function buildProblem(traced: boolean): string | undefined {
	const dir = buildDir(traced);
	const missing = PROGRAMS.filter((p) => !existsSync(join(dir, p)));
	if (missing.length) return `${dir} has no ${missing.join(', ')}`;
	if (existsSync(stampFile(dir))) {
		const made = readFileSync(stampFile(dir), 'utf8').trim();
		return made === stamp(traced) ? undefined : `${dir} was built from ${made}`;
	}
	// Somebody else's build: what CMake and the build itself wrote down has to fit.
	const cache = readFileSync(join(dir, 'CMakeCache.txt'), 'utf8');
	const value = (name: string) => new RegExp(`^${name}:\\w+=(.*)$`, 'm').exec(cache)?.[1];
	if (value('CMAKE_HOME_DIRECTORY') !== REFERENCE_SOURCE) {
		return `${dir} was built from ${value('CMAKE_HOME_DIRECTORY')}`;
	}
	if (value('CMAKE_BUILD_TYPE') !== 'Release') return `${dir} is not a Release build`;
	const [option] = BACKEND;
	if (value(option) !== 'ON') return `${dir} was built without ${option}=ON`;
	const version = /"(\w+) /.exec(readFileSync(join(dir, 'version.h'), 'utf8'))?.[1] ?? 'unknown';
	if (!referenceCommit().startsWith(version)) return `${dir} was built from commit ${version}`;
	return undefined;
}

export async function build(options: { traced: boolean; force?: boolean }): Promise<string> {
	const { traced } = options;
	const dir = buildDir(traced);
	const problem = buildProblem(traced);
	if (!problem && !options.force) return dir;
	if (traced ? TRACED_BUILD : REFERENCE_BUILD) {
		throw new UserError(problem ?? `${dir} was given to the suite: it does not build there`);
	}
	mkdirSync(CACHE, { recursive: true });
	rmSync(stampFile(dir), { force: true });
	const configure = ['cmake', '-S', REFERENCE_SOURCE, '-B', dir, '-G', 'Ninja'];
	configure.push('-DCMAKE_BUILD_TYPE=Release', ...BACKEND.map((option) => `-D${option}=ON`));
	if (traced) {
		const ggml = join(CACHE, 'ggml-traced');
		makeTracedGgml(join(REFERENCE_SOURCE, 'ggml'), ggml);
		configure.push(`-DGGML_SOURCE_DIR=${ggml}`);
	}
	const compile = ['cmake', '--build', dir, '--target', ...PROGRAMS];
	for (const command of [configure, compile]) {
		process.stderr.write(`$ ${command.join(' ')}\n`);
		const ran = await run(command);
		if (ran.code !== 0) {
			const log = join(CACHE, 'build-failed.log');
			writeFileSync(log, `${ran.stdout}\n${ran.stderr.map((l) => l.text).join('\n')}\n`);
			throw new UserError(`${command[0]} ${howItEnded(ran)}. Its output is in ${log}`);
		}
	}
	writeFileSync(stampFile(dir), `${stamp(traced)}\n`);
	return dir;
}

/** The usable build, or an error that says how to get one. */
export function readyBuild(traced = false): string {
	const problem = buildProblem(traced);
	if (problem) {
		const flag = traced ? ' --traced' : '';
		throw new UserError(`${problem}. Run: bun blood/parity/reference.ts build${flag}`);
	}
	return buildDir(traced);
}

/** The reference's own command line for one of the contract's. */
export function referenceCommand(inv: Invocation): [Program, ...string[]] {
	switch (inv.command) {
		case 'probe lm': {
			const seqs = sequences(inv.ids);
			if (seqs.some((s) => s.length < 2)) {
				throw new UserError('test-lm keeps the last id for the decode: 2 ids a sequence at least');
			}
			const ids = seqs.map((s) => s.map(String));
			return ['test-lm', inv.model, inv.out, ...ids.flatMap((s, i) => (i ? ['/', ...s] : s))];
		}
		case 'probe nar': {
			const mode = 'rawT' in inv.at ? ['velocity', inv.at.rawT] : ['solve', inv.at.steps];
			if (!('rawT' in inv.at) && inv.at.solver !== 'midpoint') {
				throw new UserError(`test-nar solves with midpoint only, not ${inv.at.solver}`);
			}
			const variations = '1';
			return [
				'test-nar',
				inv.model,
				inv.ids,
				inv.x,
				String(inv.frames),
				variations,
				...mode.map(String),
				inv.out
			];
		}
		case 'probe vae':
			// 512 frames a tile, as the pipeline decodes; the program's own default is one tile.
			return ['test-vae', inv.vae, inv.latents, String(inv.frames), inv.out, '512'];
		case 'generate': {
			const argv: [Program, ...string[]] = ['yue-synth', '--model', inv.model, '--vae', inv.vae];
			argv.push('--request', inv.request, '--out', inv.out);
			const flags: [string, string | number | undefined][] = [
				['--tokens', inv.tokens],
				['--latent', inv.latent],
				['--score', inv.score],
				['--duration', inv.duration],
				['--steps', inv.steps],
				['--seed', inv.seed],
				['--lm-seed', inv.lmSeed]
			];
			for (const [flag, value] of flags) if (value !== undefined) argv.push(flag, String(value));
			return argv;
		}
	}
}

interface Request {
	abc?: string;
	cot?: string;
	semantic_tokens?: string;
}

/** Whether a request ends with a score to write: planned, or given. */
export function hasScore(requestFile: string): boolean {
	const r = JSON.parse(readFileSync(requestFile, 'utf8')) as Request;
	if (r.semantic_tokens && !r.abc) return false;
	return r.cot !== 'off';
}

export interface ReferenceRun {
	ran: Ran;
	ok: boolean;
	/** Why it failed, or what was odd about a run that counts as good. */
	note?: string;
	timings?: Timings;
}

export interface ReferenceOptions {
	/** Write a dispatch trace here: needs the traced build. */
	trace?: string;
	/** Decode on the processor, in float32 throughout. Only `probe vae`. */
	cpu?: boolean;
	echo?: boolean;
	timeoutMs?: number;
	onStart?: (pid: number) => void;
}

export async function runReference(
	inv: Invocation,
	options: ReferenceOptions = {}
): Promise<ReferenceRun> {
	const dir = readyBuild(options.trace !== undefined);
	const [program, ...args] = referenceCommand(inv);
	if (options.cpu) args.unshift('--device', 'CPU');
	const outputs = outputsOf(inv, inv.command === 'generate' && hasScore(inv.request));
	// A file left from before must not pass for this run's.
	for (const { path } of outputs) rmSync(path, { force: true });
	// The GPU that machine.ts describes and the port takes too: the first, or the one YUE2_GPU picks.
	const extra: NodeJS.ProcessEnv =
		process.platform === 'darwin' ? {} : { GGML_VK_VISIBLE_DEVICES: String(referenceGpu()) };
	if (options.trace) {
		rmSync(options.trace, { force: true });
		extra.GGML_TRACE_FILE = resolve(options.trace);
	}
	// ggml's other kernels: the reference's own rounding noise, to try the tolerances on.
	if (inv.fastMath) {
		if (process.platform === 'darwin') extra.GGML_METAL_TENSOR_DISABLE = '1';
		else {
			extra.GGML_VK_DISABLE_COOPMAT = '1';
			extra.GGML_VK_DISABLE_INTEGER_DOT_PRODUCT = '1';
		}
	}
	const ran = await run([join(dir, program), ...args], {
		env: cleanEnv(extra),
		echo: options.echo,
		timeoutMs: options.timeoutMs,
		onStart: options.onStart
	});
	const problem = incomplete(outputs);
	let note: string | undefined;
	if (ran.code !== 0) {
		// The test programs exit before ggml has let go of its memory, and ggml aborts over it. The
		// files are written and closed by then.
		note = `${program} ${howItEnded(ran)}`;
		const lateAbort = !problem && ran.signal === 'SIGABRT' && program !== 'yue-synth';
		if (!lateAbort) return { ran, ok: false, note: `${note}\n${tail(ran)}` };
		note += ' after writing every output';
	} else if (problem) {
		return { ran, ok: false, note: problem };
	}
	let timings: Timings | undefined;
	if (inv.command === 'generate') {
		timings = parseReferenceLog(ran.stderr, ran.wallMs);
		if (inv.timings) {
			writeFileSync(`${inv.timings}.part`, JSON.stringify(timings, null, '\t') + '\n');
			renameSync(`${inv.timings}.part`, inv.timings);
		}
	}
	return { ran, ok: true, note, timings };
}

export function builtAt(traced: boolean): string {
	return statSync(join(buildDir(traced), 'yue-synth')).mtime.toISOString();
}
