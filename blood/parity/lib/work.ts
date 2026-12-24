// How much each engine asks of the GPU, counted from dispatch traces. Unlike a time, a count is the
// same on a busy machine.

import { existsSync, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { buildProblem, runReference } from './reference.ts';
import { CANDIDATE_CWD, type Candidate } from './candidate.ts';
import { MODELS, type ModelId } from './config.ts';
import { toArgv, type Invocation } from './contract.ts';
import { latents, MUSIC_END, noise, promptIds, store } from './inputs.ts';
import { LATENT_DIM } from './outputs.ts';
import { howItEnded, run } from './process.ts';
import { readTrace, type Dispatch } from './trace.ts';

export interface Count {
	dispatches: number;
	/** Dispatches that wait for the ones before them. */
	barriers: number;
	/** Compute encoders. The reference gives each a command buffer of its own. */
	encoders: number;
}

export const UNITS = [
	['prompt', 'a prompt of 500 tokens'],
	['token', 'a token'],
	['token3', 'a token, 3 streams'],
	['evaluation', 'an evaluation'],
	['tile', 'a decoder tile']
] as const;
export type Unit = (typeof UNITS)[number][0];
export type Work = Partial<Record<Unit, Count>> & { missing?: string };

export function count(dispatches: Dispatch[]): Count {
	return {
		dispatches: dispatches.length,
		barriers: dispatches.filter((d) => d.barrier).length,
		encoders: new Set(dispatches.map((d) => d.encoder)).size
	};
}

/** What one of `units` costs, from two runs that differ in nothing but how many there are. */
export function difference(more: Count, less: Count, units: number): Count {
	return {
		dispatches: (more.dispatches - less.dispatches) / units,
		barriers: (more.barriers - less.barriers) / units,
		encoders: (more.encoders - less.encoders) / units
	};
}

/** The forwards of the AR half: each one starts by looking up its tokens in the quantized table. */
export function forwards(trace: Dispatch[]): Dispatch[][] {
	const starts = trace.flatMap((d, i) => (/get_rows_q/.test(d.pipeline) ? [i] : []));
	return starts.map((at, i) => trace.slice(at, starts[i + 1]));
}

/** Runs the probes with a trace. `under` missing: the traced reference. */
export async function measureWork(
	model: ModelId,
	under: Candidate | undefined,
	fastMath: boolean,
	dir: string
): Promise<Work> {
	if (!under) {
		const problem = buildProblem(true);
		if (problem) {
			return { missing: `${problem}: bun blood/parity/reference.ts build --traced` };
		}
	}
	const { backbone, vae } = MODELS[model];
	const file = join(dir, 'work.trace');
	const trace = async (invocation: Invocation) => {
		mkdirSync(dir, { recursive: true });
		rmSync(file, { force: true });
		if (under) {
			const ran = await run([...under.command, ...toArgv({ ...invocation, fastMath })], {
				cwd: CANDIDATE_CWD,
				env: { ...under.env, YUE2_TRACE_FILE: file }
			});
			if (ran.code !== 0) {
				const why = ran.stderr.at(-1)?.text ?? howItEnded(ran);
				throw new Error(`${invocation.command}: ${why}`);
			}
			if (!existsSync(file)) throw new Error(`${invocation.command} wrote no $YUE2_TRACE_FILE`);
		} else {
			const { ok, note } = await runReference(invocation, { trace: file });
			if (!ok) throw new Error(note);
		}
		return readTrace(file);
	};

	const lm = async (streams: number) => {
		const seqs = Array.from({ length: streams }, (_, i) => promptIds(500 + i, 501 - i).join(' '));
		const parts = forwards(
			await trace({
				command: 'probe lm',
				model: backbone,
				ids: store(`work-${streams}.txt`, seqs.join(' / ') + '\n').path,
				out: join(dir, 'lm')
			})
		);
		if (parts.length !== streams + 1) {
			throw new Error(`probe lm: ${parts.length} forwards in the trace, not ${streams + 1}`);
		}
		return parts.map(count);
	};
	const nar = async (steps: number) => {
		const ids = promptIds(1, 600);
		ids[599] = MUSIC_END;
		return count(
			await trace({
				command: 'probe nar',
				model: backbone,
				ids: store('work-ids.i32', Int32Array.from(ids)).path,
				x: store('work-x.f32', noise(2, 250 * LATENT_DIM)).path,
				frames: 250,
				at: { steps, solver: 'midpoint' },
				out: join(dir, 'v.f32')
			})
		);
	};
	const decoder = async (frames: number) =>
		count(
			await trace({
				command: 'probe vae',
				vae,
				latents: store(`work-${frames}.f32`, latents(3, frames, LATENT_DIM)).path,
				frames,
				out: join(dir, 'audio.f32')
			})
		);

	const work: Work = {};
	const missing: string[] = [];
	const part = async (measure: () => Promise<void>) => {
		try {
			await measure();
		} catch (e) {
			missing.push((e as Error).message.split('\n')[0]);
		}
	};
	await part(async () => {
		[work.prompt, work.token] = await lm(1);
		work.token3 = (await lm(3)).at(-1);
	});
	// Two evaluations a step.
	await part(async () => {
		work.evaluation = difference(await nar(3), await nar(1), 4);
	});
	// Three tiles against two: the one more is a middle tile, with both its halos.
	await part(async () => {
		work.tile = difference(await decoder(1100), await decoder(600), 1);
	});
	if (missing.length) work.missing = missing.join('; ');
	return work;
}
