// What goes out of the song as sound: the tracks that are heard in the part that was chosen, over
// which stretch of time. Worked out as the mixdown does it (audio/plan.ts), so that the page can
// show it, name what is left out, and tell whether a finished file is still what the song is.

import type { AudioFormat } from '../../audio/export';
import { mixOf, planProject, type Mix, type Plan, type Source } from '../../audio/plan';
import { frameOfBeat } from '../../audio/sound';
import type { Run } from '../../make/jobs';
import { clipStart, type Clip, type Project, type Track } from '../../model';
import type { SoundKind } from './kinds';
import { trackNames } from '../shared/names';
import { isWhole, spanOf, type Span } from './parts';

export interface Going {
	/** The project it is worked out from: without the sounds that are gone, which can't be read. */
	project: Project;
	span: Span;
	mix: Mix;
	/** What is heard in the span, in the order of the tracks. */
	sources: Source[];
	/** What plays in it, the tracks that are muted too: a file of notes has them as well. */
	written: Source[];
	heard: Track[];
	/** Tracks that would play in it and don't: muted, turned down, or another is on solo. */
	left: Track[];
	/** Of `sources`. */
	takeIds: ReadonlySet<string>;
}

export function whatGoes(p: Project, run: Run, lost: readonly string[] = []): Going {
	const project = lost.length ? { ...p, assets: p.assets.filter((a) => !lost.includes(a.id)) } : p;
	const plan: Plan = planProject(project);
	const mix = mixOf(project);
	const span = spanOf(project, run, plan);
	const inSpan = plan.sources.filter((s) => s.at < span.to && s.at + s.frames > span.from);
	const loud = new Set(mix.tracks.filter((t) => t.gain > 0).map((t) => t.id));
	const playing = new Set(inSpan.map((s) => s.trackId));
	const sources = inSpan.filter((s) => loud.has(s.trackId));
	const tracks = project.tracks.filter((t) => playing.has(t.id));
	return {
		project,
		span,
		mix,
		sources,
		written: inSpan,
		heard: tracks.filter((t) => loud.has(t.id)),
		left: tracks.filter((t) => !loud.has(t.id)),
		takeIds: new Set(sources.map((s) => s.takeId))
	};
}

/**
 * Everything a sound file depends on, as one text: a file made from another one is out of date.
 * Lyrics, the song's name and clips nobody hears are not in it; a ZIP has the stems' names.
 */
export function fileKey(going: Going, kind: SoundKind, format: AudioFormat): string {
	const { sources, mix, span, heard } = going;
	const ids = new Set(heard.map((t) => t.id));
	const names = trackNames(going.project.tracks);
	return JSON.stringify([
		kind,
		format,
		kind === 'stems' ? heard.map((t) => names[t.id]) : [],
		sources.map((s) => ({ ...s, clipId: '', takeId: '' })),
		mix.tracks.filter((t) => ids.has(t.id)),
		mix.master,
		span.from,
		span.to
	]);
}

/** Where a clip lies in a span, as shares of its width (it may stick out at both ends); null: not. */
export function placeIn(
	p: Pick<Project, 'sections' | 'meter' | 'tempo'>,
	clip: Clip,
	span: Pick<Span, 'from' | 'to'>
): { left: number; width: number } | null {
	const start = clipStart(p, clip);
	if (start === null || span.to <= span.from) return null;
	const [from, to] = [start, start + clip.length].map((b) => frameOfBeat(b, p.tempo));
	if (from >= span.to || to <= span.from) return null;
	const all = span.to - span.from;
	return { left: (from - span.from) / all, width: (to - from) / all };
}

/** The sections of a run in its span, as shares of its width: what rings on after is in none. */
export function sectionsIn(
	p: Project,
	run: Run,
	starts: readonly number[],
	span: Pick<Span, 'from' | 'to'>
): { index: number; left: number; width: number }[] {
	const all = Math.max(1, span.to - span.from);
	const last = isWhole(p, run) ? p.sections.length - 1 : run.last;
	const out = [];
	for (let i = Math.max(0, run.first); i <= last; i++) {
		const [from, to] = [starts[i], starts[i + 1]].map((b) => frameOfBeat(b, p.tempo));
		out.push({ index: i, left: (from - span.from) / all, width: (to - from) / all });
	}
	return out;
}
