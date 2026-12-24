// Builds both sides of cpu.ts under .cache/cpu: the reference's programs from the engine's own source,
// and the Blood program from a copy of its packages.

import { execFileSync } from 'node:child_process';
import {
	cpSync,
	existsSync,
	mkdirSync,
	readFileSync,
	rmSync,
	symlinkSync,
	writeFileSync
} from 'node:fs';
import { join } from 'node:path';
import { CACHE, PARITY, REFERENCE_SOURCE, ROOT, UserError } from '../lib/config.ts';
import { sha256 } from '../lib/inputs.ts';
import { howItEnded, run, tail } from '../lib/process.ts';
import { build as buildReference, referenceCommit } from '../lib/reference.ts';

export const WORK = join(CACHE, 'cpu');
const SOURCES = join(PARITY, 'cpu/reference');
const VENDOR_SRC = join(REFERENCE_SOURCE, 'src');

/**
 * The flags the engine itself is built with. They matter: at -O3 clang fuses `a + b * c` into one
 * rounding, and merges sinf and cosf of one number into a function that rounds by itself. On x86-64 nothing
 * is fused: the engine's own code (unlike ggml's) is built for any such processor.
 */
const FLAGS = [
	...['-O3', '-DNDEBUG', '-std=gnu++17', '-w'],
	...(process.platform === 'darwin' ? ['-arch', 'arm64'] : [])
];

/** The compiler of the port. Several versions can be there, and package.lock holds for one. */
const BLOOD = process.env.YUE2_BLOOD ?? 'blood';

interface Program {
	/** Folders to look for headers in, before the engine's own. */
	includes?: string[];
	links?: string[];
	/** The prepared sources it needs. */
	needs?: ('nar functions' | 'stand-ins')[];
}

const GENERATED = join(WORK, 'generated');
const STAND_IN_SRC = join(WORK, 'stand-ins/src');
const vendor = (path: string) => join(REFERENCE_SOURCE, path);

const PROGRAMS: Record<string, Program> = {
	sample: {},
	logits: {},
	solve: { includes: [GENERATED], needs: ['nar functions'] },
	tokenizer: { links: ['ggml-base'] },
	request: { links: ['request.cpp', 'yyjson'] },
	guard: { includes: [vendor('tests')] },
	wav: {},
	pipeline: {
		includes: [STAND_IN_SRC, vendor('ggml/src')],
		links: ['request.cpp', 'yyjson', 'ggml-base', 'ggml-cpu'],
		needs: ['stand-ins']
	}
};

/** The text of a function at the top level of a C++ file. */
function cutFunction(source: string, start: string, file: string): string {
	const from = source.indexOf(start);
	if (from < 0 || source.indexOf(start, from + 1) >= 0) {
		throw new UserError(`${file} should have "${start}" once: cpu/build.ts needs a look`);
	}
	return source.slice(from, source.indexOf('\n}\n', from) + 3);
}

/** The functions of nar.h that need no ggml, for solve.cpp. */
function writeNarFunctions() {
	const source = readFileSync(join(VENDOR_SRC, 'nar.h'), 'utf8');
	const functions = [
		'static float nar_shift_t(',
		'static void nar_time_features(',
		'static void nar_pos_features(',
		'static float nar_logit_clamped(',
		'static bool nar_solve('
	].map((start) => cutFunction(source, start, 'nar.h'));
	mkdirSync(GENERATED, { recursive: true });
	writeFileSync(join(GENERATED, 'nar_functions.h'), functions.join('\n'));
}

/** The forward passes, and the line each begins with in the copy: a call of cpu/reference/networks.h. */
const STAND_INS: [file: string, start: string, line: string][] = [
	[
		'qwen3-lm.h',
		'static bool qw3lm_forward(',
		'return stand_in_forward(kv, token_ids, n_tokens, kv_set, logits, row0, rows);'
	],
	[
		'qwen3-lm.h',
		'static bool qw3lm_forward_batch(',
		'return stand_in_batch(kv, token_ids, kv_sets, N, logits, row0, rows);'
	],
	['qwen3-lm.h', 'static void qw3lm_kv_copy(', 'stand_in_copy(src, dst);'],
	[
		'nar.h',
		'static bool nar_velocity(',
		'return stand_in_velocity(kv, x_t, T_lat, M, ar_len, kv_set, nar_shift_t(n, raw_t), v_out);'
	],
	[
		'vae.h',
		'static int vae_ggml_decode_tiled(',
		'return stand_in_decode(latent, T_latent, audio_out);'
	]
];

/** A copy of the engine's source whose networks are the stand-ins. */
function writeStandIns() {
	rmSync(join(WORK, 'stand-ins'), { recursive: true, force: true });
	cpSync(VENDOR_SRC, STAND_IN_SRC, { recursive: true });
	// Headers name a few files beside src/
	for (const beside of ['mp3', 'muscriptor', 'vendor']) {
		symlinkSync(vendor(beside), join(WORK, 'stand-ins', beside));
	}
	for (const [file, start, line] of STAND_INS) {
		const path = join(STAND_IN_SRC, file);
		const source = readFileSync(path, 'utf8');
		const body = cutFunction(source, start, file);
		const open = body.indexOf('{\n') + 2;
		writeFileSync(
			path,
			source.replace(body, () => `${body.slice(0, open)}    ${line}\n${body.slice(open)}`)
		);
	}
}

const hashOf = (files: string[]) =>
	sha256(files.map((f) => `${f} ${sha256(readFileSync(f))}`).join('\n'));

async function compile(command: string[], what: string, cwd?: string) {
	const ran = await run(command, { cwd });
	if (ran.code !== 0) {
		throw new UserError(
			`${what} was not built: ${command[0]} ${howItEnded(ran)}\n${ran.stdout}${tail(ran, 40)}`
		);
	}
}

/** Builds what has changed of the reference's programs. Returns where each one is. */
export async function buildReferencePrograms(): Promise<(name: string) => string> {
	const libraries = await buildReference({ traced: false });
	const bin = join(WORK, 'bin');
	mkdirSync(bin, { recursive: true });
	const compiler = execFileSync('c++', ['--version'], { encoding: 'utf8' });
	const everything = [
		referenceCommit(),
		compiler,
		FLAGS.join(' '),
		libraries,
		JSON.stringify(STAND_INS)
	];
	const shared = ['shared.h', 'networks.h'].map((f) => join(SOURCES, f));
	const stale = Object.entries(PROGRAMS)
		.map(([name, program]) => {
			const source = join(SOURCES, `${name}.cpp`);
			const stamp = sha256(
				[...everything, JSON.stringify(program), hashOf([source, ...shared])].join('\n')
			);
			return { name, program, source, stamp, stampFile: join(bin, `${name}.stamp`) };
		})
		.filter(
			({ name, stamp, stampFile }) =>
				!existsSync(join(bin, name)) ||
				!existsSync(stampFile) ||
				readFileSync(stampFile, 'utf8') !== stamp
		);
	const needs = new Set(stale.flatMap(({ program }) => program.needs ?? []));
	if (needs.has('nar functions')) writeNarFunctions();
	if (needs.has('stand-ins')) writeStandIns();
	await Promise.all(
		stale.map(async ({ name, program, source, stamp, stampFile }) => {
			rmSync(stampFile, { force: true });
			const folders = [
				SOURCES,
				...(program.includes ?? []),
				...['src', '', 'vendor', 'vendor/yyjson', 'ggml/include'].map(vendor)
			];
			const links = (program.links ?? []).map((l) => {
				if (l === 'request.cpp') return join(VENDOR_SRC, l);
				return l === 'yyjson' ? join(libraries, 'libyyjson.a') : `-l${l}`;
			});
			const command = ['c++', ...FLAGS, ...folders.map((f) => `-I${f}`), source, ...links];
			command.push(`-L${libraries}`, `-Wl,-rpath,${libraries}`, '-o', join(bin, name));
			await compile(command, `The reference's ${name}`);
			writeFileSync(stampFile, stamp);
		})
	);
	return (name) => join(bin, name);
}

/** A small mistake in blood/core that cpu.ts must catch. */
export interface Mistake {
	name: string;
	/** The part of cpu.ts that has to notice. */
	part: string;
	file: string;
	from: string;
	to: string;
}

const PACKAGES = {
	core: 'blood/core',
	libm: 'blood/parity/cpu/libm',
	exact: 'blood/parity/cpu/exact'
};

/** Builds the Blood program, with a mistake in it when one is given. Returns where it is. */
export async function buildCandidate(mistake?: Mistake): Promise<string> {
	const dir = join(WORK, mistake ? `mistakes/${mistake.name}` : 'candidate');
	const workspace = join(dir, 'workspace');
	mkdirSync(workspace, { recursive: true });
	writeFileSync(
		join(workspace, 'workspace.blood'),
		`Workspace { members: [${Object.keys(PACKAGES)
			.map((p) => `"${p}"`)
			.join(', ')}] }\n`
	);
	for (const [name, from] of Object.entries(PACKAGES)) {
		// The compiler takes no links: copy, and keep its store
		rmSync(join(workspace, name), { recursive: true, force: true });
		cpSync(join(ROOT, from), join(workspace, name), {
			recursive: true,
			filter: (path) => !path.endsWith('/.blood')
		});
	}
	if (mistake) {
		const path = join(workspace, 'core', mistake.file);
		const source = readFileSync(path, 'utf8');
		if (source.split(mistake.from).length !== 2) {
			throw new UserError(
				`blood/core/${mistake.file} should have this once, for the mistake "${mistake.name}" ` +
					`(MISTAKES in cpu/parts.ts):\n${mistake.from}`
			);
		}
		writeFileSync(
			path,
			source.replace(mistake.from, () => mistake.to)
		);
	}
	const program = join(dir, 'exact');
	await compile([BLOOD, 'build', 'exact.main', '-o', program], 'The Blood side', workspace);
	return program;
}
