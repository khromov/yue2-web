// The reference's outputs, kept until something they depend on changes.

import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { caseHash, type Case } from './cases.ts';
import { CACHE, UserError } from './config.ts';
import { toArgv, type Invocation } from './contract.ts';
import { sha256 } from './inputs.ts';
import { describe, machine } from './machine.ts';
import { outputsOf, type Output } from './outputs.ts';
import { hasScore, referenceCommit, runReference } from './reference.ts';
import type { Timings } from './timings.ts';

interface Meta {
	case: string;
	reference: string;
	machine: string;
	made: string;
	argv: string[];
	wallMs: number;
	note?: string;
	files: Record<string, { bytes: number; sha256: string }>;
}

export interface Golden {
	dir: string;
	outputs: Output[];
	/** Of the run that made it: for its counts, not its speed. */
	timings?: Timings;
	/** Made just now, rather than found. */
	fresh: boolean;
	meta: Meta;
}

const GOLDENS = join(CACHE, 'goldens');

/** ggml's results change with the GPU generation and may with the OS, so both are in the key. */
export function goldenKey(c: Case): string {
	const m = machine();
	return sha256([caseHash(c), referenceCommit(), m.gpu, m.build].join('\n')).slice(0, 16);
}

export const goldenDir = (c: Case) => join(GOLDENS, `${c.name}-${goldenKey(c)}`);

export function outputsFor(inv: Invocation): Output[] {
	return outputsOf(inv, inv.command === 'generate' && hasScore(inv.request));
}

function load(c: Case, dir: string): Golden | undefined {
	const metaFile = join(dir, 'meta.json');
	if (!existsSync(metaFile)) return undefined;
	const meta = JSON.parse(readFileSync(metaFile, 'utf8')) as Meta;
	const outputs = c.refused ? [] : outputsFor(c.plan((name) => join(dir, name)).invocation);
	for (const { path } of outputs) {
		const made = meta.files[basename(path)];
		if (!made || !existsSync(path) || sha256(readFileSync(path)) !== made.sha256) {
			process.stderr.write(`${path} is damaged: making the golden again\n`);
			return undefined;
		}
	}
	const timings = join(dir, 'timings.json');
	return {
		dir,
		outputs,
		timings: existsSync(timings)
			? (JSON.parse(readFileSync(timings, 'utf8')) as Timings)
			: undefined,
		fresh: false,
		meta
	};
}

export async function golden(c: Case, options: { force?: boolean } = {}): Promise<Golden> {
	const dir = goldenDir(c);
	const found = options.force ? undefined : load(c, dir);
	if (found) return found;
	const part = `${dir}.${process.pid}`;
	mkdirSync(part, { recursive: true });
	try {
		const { invocation } = c.plan((name) => join(part, name));
		const { ran, ok, note } = await runReference(invocation);
		writeFileSync(join(part, 'log.txt'), ran.stderr.map((l) => l.text).join('\n') + '\n');
		const refusal = c.refused && ran.stderr.find((l) => l.text.includes(c.refused as string));
		if (c.refused) {
			if (ran.code !== 1 || !refusal) {
				throw new UserError(`${c.name}: the reference did not refuse this request`);
			}
		} else if (!ok) {
			throw new UserError(`${c.name}: the reference failed: ${note ?? ''}`);
		}
		const files: Meta['files'] = {};
		for (const { path } of c.refused ? [] : outputsFor(invocation)) {
			const data = readFileSync(path);
			files[basename(path)] = { bytes: data.length, sha256: sha256(data) };
		}
		const meta: Meta = {
			case: c.name,
			reference: referenceCommit(),
			machine: describe(machine()),
			made: new Date().toISOString(),
			argv: toArgv(c.plan((name) => join(dir, name)).invocation),
			wallMs: Math.round(ran.wallMs),
			note: refusal ? refusal.text : note,
			files
		};
		writeFileSync(join(part, 'meta.json'), JSON.stringify(meta, null, '\t') + '\n');
		rmSync(dir, { recursive: true, force: true });
		renameSync(part, dir);
	} finally {
		rmSync(part, { recursive: true, force: true });
	}
	const made = load(c, dir);
	if (!made) throw new Error(`${c.name}: the golden just made cannot be read`);
	return { ...made, fresh: true };
}

/**
 * The decoder's output in float32, from the reference on the processor. On the GPU its kernels round
 * to half precision on the way, so it is not the exact result either: this says how far off it is.
 */
export async function float32Decode(c: Case): Promise<string> {
	const path = join(goldenDir(c), 'float32.f32');
	if (existsSync(path)) return path;
	const part = `${path}.${process.pid}`;
	const { invocation } = c.plan(() => part);
	const { ok, note } = await runReference(invocation, { cpu: true });
	if (!ok) throw new UserError(`${c.name}: the decode on the processor failed: ${note ?? ''}`);
	renameSync(part, path);
	return path;
}
