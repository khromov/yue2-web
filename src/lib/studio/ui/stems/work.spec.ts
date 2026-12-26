import { describe, expect, it } from 'vitest';
import { newClip, newTrack } from '../../make/takes';
import { testSection, testSong } from '../../make/test-tools';
import type { Project, StemKind, Track } from '../../model';
import type { StudioJob } from '../../state/queue.svelte';
import type { Studio } from '../../state/studio.svelte';
import { changesOf, failedOn, jobOn, takesBand } from './work';

const split = (t: Track): Track => ({
	...t,
	clips: [
		{
			...newClip({ id: 's' }, 4),
			takes: [{ origin: { type: 'split', songId: 'x' } } as Track['clips'][number]['takes'][number]]
		}
	]
});
const track = (kind: StemKind) => newTrack(kind, '');

describe('the band’s stems', () => {
	it('come to tracks that have some, else to the first of a kind the splitter knows', () => {
		const [vocals, mine, bass, strings, recording] = [
			split(track('vocals')),
			track('vocals'),
			track('bass'),
			track('strings'),
			track('recording')
		];
		const p = { tracks: [vocals, mine, bass, strings, recording] };
		expect(p.tracks.map((t) => takesBand(p, t))).toEqual([true, false, true, false, false]);
	});
});

const studioWith = (p: Project, found: Partial<StudioJob> | null, failed: object[] = []) =>
	({ project: p, queue: { jobFor: () => found, failed } }) as unknown as Studio;

describe('the job for a place', () => {
	const band = { trackId: null, stem: null };
	const p = { ...testSong([testSection('verse', 2)]), tracks: [track('bass'), track('strings')] };
	const [bass, strings] = p.tracks;

	it('is the band’s where the band’s stems go, and nowhere else', () => {
		const s = studioWith(p, band);
		expect(jobOn(s, bass, 'v')).toBe(band);
		expect(jobOn(s, strings, 'v')).toBeNull();
	});

	it('is a stem’s own on any track, and none outside the sections', () => {
		const own = { trackId: strings.id, stem: 'strings' as const };
		expect(jobOn(studioWith(p, own), strings, 'v')).toBe(own);
		expect(jobOn(studioWith(p, own), strings, null)).toBeNull();
	});
});

describe('what went wrong at a place', () => {
	const p = testSong([testSection('verse', 2), testSection('chorus', 2)]);
	const [verse, chorus] = p.sections.map((s) => s.id);
	const job = (over: object) => ({
		projectId: p.id,
		kind: 'stem',
		trackId: 't',
		sectionIds: [verse],
		...over
	});
	const at = { trackId: 't', run: { first: 0, last: 0 } };

	it('is the newest failure of that track in those sections', () => {
		const [old, last] = [job({}), job({})];
		expect(failedOn(studioWith(p, null, [old, last]), at)).toBe(last);
	});

	it.each([
		['another track', { trackId: null }],
		['another section', { sectionIds: [chorus] }],
		['another song', { projectId: 'x' }],
		['listening to a take', { kind: 'notes' }]
	])('is not that of %s', (_what, over) => {
		expect(failedOn(studioWith(p, null, [job(over)]), at)).toBeNull();
	});
});

describe('what is to be made', () => {
	it('is what is silent, out of date or empty at its end', () => {
		const states = [
			{ silent: false, open: 0, reasons: [] },
			{ silent: true, open: 8, reasons: [] },
			{ silent: false, open: 2, reasons: ['chords' as const] },
			{ silent: false, open: 2, reasons: [] }
		];
		expect(changesOf(states)).toEqual([
			{ index: 1, what: 'missing', reasons: [] },
			{ index: 2, what: 'changed', reasons: ['chords'] },
			{ index: 3, what: 'open', reasons: [] }
		]);
	});
});
