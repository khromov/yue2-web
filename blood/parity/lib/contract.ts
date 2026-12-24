// The candidate's command line, in one place: README.md describes it for people.

import { UserError } from './config.ts';

export interface ProbeLm {
	command: 'probe lm';
	model: string;
	/** Text file: token ids, the sequences separated by "/". */
	ids: string;
	/** Prefix of the logits files. */
	out: string;
}

export interface ProbeNar {
	command: 'probe nar';
	model: string;
	ids: string;
	x: string;
	frames: number;
	at: { rawT: number } | { steps: number; solver: string };
	out: string;
}

export interface ProbeVae {
	command: 'probe vae';
	vae: string;
	latents: string;
	frames: number;
	out: string;
}

export interface Generate {
	command: 'generate';
	model: string;
	vae: string;
	request: string;
	out: string;
	tokens?: string;
	latent?: string;
	score?: string;
	duration?: number;
	steps?: number;
	seed?: number;
	lmSeed?: number;
	timings?: string;
}

export type Invocation = (ProbeLm | ProbeNar | ProbeVae | Generate) & { fastMath?: boolean };

const GENERATE_FLAGS = [
	['--tokens', 'tokens'],
	['--latent', 'latent'],
	['--score', 'score'],
	['--duration', 'duration'],
	['--steps', 'steps'],
	['--seed', 'seed'],
	['--lm-seed', 'lmSeed'],
	['--timings', 'timings']
] as const;

/** A number as a flag: never in exponent notation, which not every parser reads. */
const num = (n: number) => {
	const s = String(n);
	if (/e/i.test(s)) throw new Error(`${s} is not plain decimal`);
	return s;
};

export function toArgv(inv: Invocation): string[] {
	const argv = inv.command.split(' ');
	switch (inv.command) {
		case 'probe lm':
			argv.push('--model', inv.model, '--ids', inv.ids, '--out', inv.out);
			break;
		case 'probe nar':
			argv.push('--model', inv.model, '--ids', inv.ids, '--x', inv.x);
			argv.push('--frames', num(inv.frames));
			if ('rawT' in inv.at) argv.push('--raw-t', num(inv.at.rawT));
			else argv.push('--solve', num(inv.at.steps), '--solver', inv.at.solver);
			argv.push('--out', inv.out);
			break;
		case 'probe vae':
			argv.push('--vae', inv.vae, '--latents', inv.latents, '--frames', num(inv.frames));
			argv.push('--out', inv.out);
			break;
		case 'generate':
			argv.push('--model', inv.model, '--vae', inv.vae, '--request', inv.request, '--out', inv.out);
			for (const [flag, key] of GENERATE_FLAGS) {
				const value = inv[key];
				if (value !== undefined) argv.push(flag, typeof value === 'number' ? num(value) : value);
			}
	}
	if (inv.fastMath) argv.push('--fast-math');
	return argv;
}

export function parseArgv(argv: string[]): Invocation {
	const words = argv[0] === 'probe' ? 2 : 1;
	const command = argv.slice(0, words).join(' ');
	const flags = new Map<string, string>();
	let fastMath = false;
	for (let i = words; i < argv.length; i++) {
		if (argv[i] === '--fast-math') {
			fastMath = true;
			continue;
		}
		if (!argv[i].startsWith('--') || i + 1 >= argv.length) {
			throw new UserError(`${command}: what is "${argv[i]}"?`);
		}
		flags.set(argv[i], argv[++i]);
	}
	const text = (flag: string) => {
		const value = flags.get(flag);
		if (value === undefined) throw new UserError(`${command}: ${flag} is missing`);
		flags.delete(flag);
		return value;
	};
	const number = (flag: string) => {
		const value = text(flag);
		const n = Number(value);
		if (value.trim() === '' || !Number.isFinite(n)) {
			throw new UserError(`${command}: ${flag} ${value} is not a number`);
		}
		return n;
	};
	let inv: Invocation;
	switch (command) {
		case 'probe lm':
			inv = { command, model: text('--model'), ids: text('--ids'), out: text('--out') };
			break;
		case 'probe nar':
			inv = {
				command,
				model: text('--model'),
				ids: text('--ids'),
				x: text('--x'),
				frames: number('--frames'),
				at: flags.has('--solve')
					? { steps: number('--solve'), solver: text('--solver') }
					: { rawT: number('--raw-t') },
				out: text('--out')
			};
			break;
		case 'probe vae':
			inv = {
				command,
				vae: text('--vae'),
				latents: text('--latents'),
				frames: number('--frames'),
				out: text('--out')
			};
			break;
		case 'generate': {
			const optional = <T>(flag: string, read: (flag: string) => T) =>
				flags.has(flag) ? read(flag) : undefined;
			inv = {
				command,
				model: text('--model'),
				vae: text('--vae'),
				request: text('--request'),
				out: text('--out'),
				tokens: optional('--tokens', text),
				latent: optional('--latent', text),
				score: optional('--score', text),
				duration: optional('--duration', number),
				steps: optional('--steps', number),
				seed: optional('--seed', number),
				lmSeed: optional('--lm-seed', number),
				timings: optional('--timings', text)
			};
			break;
		}
		default:
			throw new UserError(
				`unknown command "${command}": probe lm, probe nar, probe vae or generate`
			);
	}
	const left = [...flags.keys()];
	if (left.length) throw new UserError(`${command}: unknown ${left.join(', ')}`);
	return { ...inv, fastMath };
}
