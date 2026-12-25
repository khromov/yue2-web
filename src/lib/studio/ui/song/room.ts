// How much storage a song takes, to say so before it is made and not after.

import { SAMPLE_RATE } from '../../../yue2/constants';
import { sectionBeats, secondsPerBeat, type Project } from '../../model';
import type { Go } from './go';

/** Two channels of 24 bits: how sounds are stored. */
const A_SECOND = SAMPLE_RATE * 2 * 3;

/** Bytes for what the key makes: each take is the whole song's sound, and a stem each of what is new. */
export function bytesFor(
	p: Pick<Project, 'sections' | 'meter' | 'tempo'>,
	go: Go,
	takes: number,
	stems: number
): number {
	const seconds = p.sections.map((s) => sectionBeats(s, p.meter) * secondsPerBeat(p.tempo));
	const sum = (all: readonly number[]) => all.reduce((a, b) => a + b, 0);
	const song = sum(seconds);
	const runs = go.what === 'changed' ? go.runs : go.what === 'again' && go.run ? [go.run] : null;
	if (!runs) return takes * (1 + stems) * song * A_SECOND;
	const each = runs.map(({ first, last }) => song + stems * sum(seconds.slice(first, last + 1)));
	return takes * sum(each) * A_SECOND;
}

/** What is left for the site, as the browser guesses it; null: it doesn't say, or can't be right. */
export function roomLeft(o: { usage: number | null; quota: number | null }): number | null {
	if (o.usage === null || !o.quota) return null;
	return Math.max(0, o.quota - o.usage);
}
