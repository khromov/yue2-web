// The song as samples: the same plan, chunks and graph as the player, rendered offline a stretch
// at a time (a whole song's sources at once would not fit), then limited.

import { CancelledError } from '../../yue2/cancelled';
import type { Project } from '../model';
import { chunksOf, GRID, renderChunk } from './chunks';
import { MixGraph } from './graph';
import { applyCurve, limit, type GainCurve, type LimiterReport } from './limiter';
import { mixOf, planProject, type Mix, type Plan } from './plan';
import { frameOfBeat, RATE, roomFor, startTime, type SampleSource } from './sound';

/** Left and right: two halves of one buffer. */
export type Stereo = [Float32Array<ArrayBuffer>, Float32Array<ArrayBuffer>];

export interface MixdownOptions {
	/** Quarter notes; the whole song, with what rings on after it, when absent. */
	range?: { from: number; to: number };
	/** Only these tracks, whatever mute and solo say. */
	tracks?: readonly string[];
	/** Linear, on top of the master level. */
	gain?: number;
	signal?: AbortSignal;
	onProgress?(fraction: number): void;
}

export interface Mixdown {
	/** 48 kHz. */
	channels: Stereo;
	limiter: LimiterReport;
	/** What the limiter did where: applied to each track alone, they add up to `channels`. */
	curve: GainCurve | null;
}

/** Seconds rendered at once. The graph has no memory, so stretches join exactly. */
const STRETCH = 10 * GRID;

export async function mixdown(
	project: Project,
	source: SampleSource,
	o: MixdownOptions = {}
): Promise<Mixdown> {
	const plan = planProject(project);
	const channels = await renderMix(plan, mixWith(project, o), source, o);
	const { report, curve } = limit(channels);
	return { channels, limiter: report, curve };
}

export interface Stem {
	trackId: string;
	name: string;
	channels: Stereo;
}

/** How many stems `stems` gives: the tracks that are heard in the mix. */
export function heardTracks(project: Project, o: Pick<MixdownOptions, 'tracks'> = {}): string[] {
	return mixOf(project, o.tracks)
		.tracks.filter((t) => t.gain > 0)
		.map((t) => t.id);
}

/**
 * Every track that is heard as it is in the mix, one after the other: levels, pan, master and what
 * the limiter did (`curve`, from the mixdown made with the same options) are in them, so that they
 * add up to it.
 */
export async function* stems(
	project: Project,
	source: SampleSource,
	curve: GainCurve | null,
	o: MixdownOptions = {}
): AsyncGenerator<Stem, void, void> {
	const plan = planProject(project);
	const ids = heardTracks(project, o);
	for (const [i, trackId] of ids.entries()) {
		const channels = await renderMix(plan, mixWith(project, { ...o, tracks: [trackId] }), source, {
			...o,
			onProgress: (f) => o.onProgress?.((i + f) / ids.length)
		});
		applyCurve(channels, curve);
		yield { trackId, name: project.tracks.find((t) => t.id === trackId)!.name, channels };
	}
}

function mixWith(project: Project, o: MixdownOptions): Mix {
	const mix = mixOf(project, o.tracks);
	return { ...mix, master: mix.master * (o.gain ?? 1) };
}

/** Samples of a plan under a mix, not limited: they may pass 1. */
export async function renderMix(
	plan: Plan,
	mix: Mix,
	source: SampleSource,
	o: MixdownOptions = {}
): Promise<Stereo> {
	const { range, signal } = o;
	const from = range ? Math.max(0, frameOfBeat(range.from, plan.tempo)) : 0;
	const to = range ? frameOfBeat(range.to, plan.tempo) : plan.end;
	const frames = roomFor(Math.max(0, to - from));
	// both sides in one block, as the encoder wants them: a long song is copied often enough
	const planar = new Float32Array(2 * frames);
	const out: Stereo = [planar.subarray(0, frames), planar.subarray(frames)];
	const silent = new Set(mix.tracks.filter((t) => !t.gain).map((t) => t.id));
	const heard = { ...plan, sources: plan.sources.filter((s) => !silent.has(s.trackId)) };

	for (let a = from; a < to;) {
		if (signal?.aborted) throw new CancelledError();
		const b = Math.min(to, (Math.floor(a / STRETCH) + 1) * STRETCH);
		const chunks = chunksOf(heard, from, to, { cut: 'after', near: { from: a, to: b } });
		if (chunks.length) {
			const ctx = new OfflineAudioContext(2, b - a, RATE);
			const graph = new MixGraph(ctx, ctx.destination, mix);
			await Promise.all(
				chunks.map(async (c) => {
					const samples = await renderChunk(source, c);
					const buffer = ctx.createBuffer(samples.length, c.frames, RATE);
					samples.forEach((ch, i) => buffer.copyToChannel(ch, i));
					const node = ctx.createBufferSource();
					node.buffer = buffer;
					node.connect(graph.input(c.source));
					node.start(startTime(c.at - a));
				})
			);
			const done = await ctx.startRendering();
			out.forEach((ch, i) => done.copyFromChannel(ch.subarray(a - from, b - from), i));
		}
		a = b;
		o.onProgress?.((a - from) / frames);
	}
	if (signal?.aborted) throw new CancelledError();
	return out;
}
