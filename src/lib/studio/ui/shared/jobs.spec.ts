import { afterEach, describe, expect, it } from 'vitest';
import { setLocale } from '../../../i18n/i18n.svelte';
import type { SectionKind, Track } from '../../model';
import { progressed, startProgress, type Step } from '../../state/progress';
import type { StudioJob } from '../../state/queue.svelte';
import { studioError } from '../../state/errors';
import {
	amountText,
	doingText,
	downloadOf,
	hasNoPlace,
	jobTitle,
	leftText,
	madeText,
	newsText,
	noPlaceText,
	partText,
	shareOf,
	takeText,
	waysOf,
	whyText
} from './jobs';

afterEach(() => setLocale('en'));

const kinds: SectionKind[] = ['intro', 'verse', 'chorus', 'verse', 'chorus'];
const sections = kinds.map((kind, i) => ({ id: `s${i}`, kind }));
const open = { id: 'p', sections };
const job = (kind: 'song' | 'sections' | 'stem' | 'notes', sectionIds: string[], more = {}) => ({
	kind,
	sectionIds,
	stem: null,
	projectId: 'p',
	...more
});

describe('names', () => {
	it('names what is made', () => {
		const all = sections.map((s) => s.id);
		expect(jobTitle(job('song', all), open)).toBe('The whole song');
		expect(jobTitle(job('sections', ['s4']), open)).toBe('Chorus 2, again');
		expect(jobTitle(job('stem', ['s1'], { stem: 'bass' }), open)).toBe('Bass, Verse 1');
		expect(jobTitle(job('stem', all, { stem: 'bass' }), open)).toBe('Bass, whole song');
		expect(jobTitle(job('notes', ['s1']), open)).toBe('Find the notes: Verse 1');
		expect(madeText(job('sections', ['s4']), open)).toBe('Chorus 2');
	});

	it('names no place in a song that isn’t open, or that is gone', () => {
		expect(jobTitle(job('sections', ['s4'], { projectId: 'q' }), open)).toBe('A section again');
		expect(jobTitle(job('stem', ['x'], { stem: 'drums' }), open)).toBe('Drums');
	});
});

describe('how far a step is', () => {
	const step = (more: Partial<Step>): Step => ({
		id: 'write',
		status: 'doing',
		doing: 'work',
		done: 0,
		total: 0,
		unit: 'parts',
		...more
	});

	it('is told in what it counts', () => {
		expect(amountText(step({ doing: 'download', done: 1.2e9, total: 4.3e9, unit: 'bytes' }))).toBe(
			'1.20 GB of 4.30 GB'
		);
		expect(amountText(step({ done: 12, total: 92, unit: 'seconds' }))).toBe('0:12 of 1:32');
		expect(amountText(step({ done: 0.409, total: 1 }))).toBe('40 %');
		// what a load counts in bytes is nothing to a person
		expect(amountText(step({ doing: 'load', done: 1e9, total: 2e9, unit: 'bytes' }))).toBe('50 %');
	});

	it('says how long a download still takes, no finer than it can be known', () => {
		const down = { doing: 'download', done: 1.2e9, total: 4.3e9, unit: 'bytes' } as const;
		expect(amountText(step({ ...down, left: 340 }))).toBe('1.20 GB of 4.30 GB, 6 min left');
		expect(amountText(step({ ...down, left: null }))).toBe('1.20 GB of 4.30 GB');
		expect([20, 60, 61, 560, 720, 3000, 7000, 15000].map(leftText)).toEqual([
			'1 min left',
			'1 min left',
			'2 min left',
			'10 min left',
			'10 min left',
			'50 min left',
			'2 h left',
			'4 h left'
		]);
	});

	it('says which take is made, but not while all of them wait for a download', () => {
		const progress = startProgress(['write'], 3);
		const fetch = { done: 1, total: 2, state: 'coming', left: null } as const;
		const down = progressed(progress, { type: 'fetch', progress: fetch });
		expect(takeText({ progress: down })).toBe('');
		const made = progressed(down, { type: 'take', take: 2, at: 'write' });
		expect(takeText({ progress: made })).toBe('Take 2 of 3');
		expect(takeText({ progress: startProgress(['write'], 1) })).toBe('');
	});

	it('goes on showing a download whose connection is lost', () => {
		const lost = step({ id: 'fetch', doing: 'reconnect', done: 1e9, total: 4e9, unit: 'bytes' });
		const job = { status: 'running', step: lost, progress: { overall: 0 } } as StudioJob;
		expect(downloadOf(job)).toBe(lost);
		expect([shareOf(job), amountText(lost)]).toEqual([0.25, '1.00 GB of 4.00 GB']);
		// beside the words there is no room for both
		expect(partText(job)).toBe('');
		const back = { ...job, step: { ...lost, doing: 'download' } } as StudioJob;
		expect(partText(back)).toBe('1.00 GB of 4.00 GB');
		expect(doingText({ ahead: null }, lost)).toBe('No connection, trying again');
		const busy = { ...job, step: { ...lost, doing: 'busy' } } as StudioJob;
		expect([shareOf(busy), partText(busy)]).toEqual([0.25, '']);
		expect(doingText({ ahead: null }, busy.step)).toBe('Download site busy, trying again');
	});

	it('is not made up where nobody knows', () => {
		expect(amountText(step({}))).toBe('');
	});

	it('says how many are before it on the server', () => {
		expect(doingText({ ahead: 2 }, step({ doing: 'wait' }))).toBe('2 ahead on the server');
		expect(doingText({ ahead: 0 }, step({ doing: 'wait' }))).toBe('Waiting for the server');
		expect(doingText({ ahead: null }, step({}))).toBe('Writing the music');
		expect(doingText({ ahead: null }, null)).toBe('');
	});
});

it('says why something didn’t work, in the reader’s language', () => {
	expect(whyText({ error: studioError('gpu-lost'), refusal: null })).toMatch(/graphics card/);
	expect(whyText({ error: null, refusal: 'too-long' })).toMatch(/longer than/);
	setLocale('sv');
	expect(whyText({ error: null, refusal: null })).toBe('Något gick fel.');
});

it('offers what helps, and nothing where nothing does', () => {
	const failed = (more: object) =>
		waysOf({ status: 'failed', error: null, refusal: null, ...more });
	expect(failed({ error: studioError('gpu-memory') })).toEqual(['settings', 'retry']);
	expect(failed({ refusal: 'server-down' })).toEqual(['retry', 'settings']);
	expect(failed({ refusal: 'gone' })).toEqual([]);
	expect(waysOf({ status: 'done', error: null, refusal: null })).toEqual([]);
});

describe('news', () => {
	const over = (kind: 'song' | 'sections' | 'stem', ids: string[], more = {}) => ({
		...job(kind, ids),
		status: 'done' as const,
		projectName: 'Harbour',
		songIds: ['a'],
		notesFound: null,
		error: null,
		refusal: null,
		...more
	});

	it('tells what is there now, and how much of it', () => {
		expect(newsText(over('song', []), open)).toBe('The song is ready.');
		expect(newsText(over('sections', ['s4'], { songIds: ['a', 'b'] }), open)).toBe(
			'Chorus 2: 2 takes are ready.'
		);
		expect(newsText(over('stem', ['s1'], { stem: 'bass' }), open)).toBe(
			'Bass, Verse 1: a new take is ready.'
		);
	});

	it('says when the song still plays what it had before', () => {
		const take = (id: string, songId: string) => ({ id, origin: { type: 'solo', songId } });
		const tracks = (active: string | null) =>
			[
				{ clips: [{ sectionId: 's1', active, takes: [take('old', 'x'), take('new', 'a')] }] }
			] as unknown as Track[];
		const bass = over('stem', ['s1'], { stem: 'bass' });
		const now = (active: string | null) => newsText(bass, { ...open, tracks: tracks(active) });
		expect(now('old')).toBe('Bass, Verse 1: a new take is ready. The old one still plays.');
		expect(now('new')).toBe('Bass, Verse 1: a new take is ready.');
		expect(now(null)).toBe('Bass, Verse 1: a new take is ready.');
		expect(newsText(over('song', []), { ...open, tracks: tracks('old') })).toBe(
			'The whole song: a new take is ready. The old one still plays.'
		);
	});

	it('says of a section that was deleted meanwhile that its takes have no place', () => {
		const lost = over('sections', ['s1']);
		const without = { ...open, sections: sections.filter((s) => s.id !== 's1') };
		expect(hasNoPlace(lost, open)).toBe(false);
		expect(hasNoPlace(lost, without)).toBe(true);
		expect(hasNoPlace({ ...lost, projectId: 'q' }, without)).toBe(false);
		// its clip was moved to another section first, and has them
		const moved = [
			{ clips: [{ sectionId: 's2', takes: [{ origin: { type: 'split', songId: 'a' } }] }] }
		] as unknown as Track[];
		expect(hasNoPlace(lost, { ...without, tracks: moved })).toBe(false);
		expect(noPlaceText(lost, open)).toBe(
			'Verse 1 was deleted, so what was made for it has no place in the song.'
		);
		expect(noPlaceText(lost, null)).toMatch(/^What it was made for is deleted/);
	});

	it('names the song when it is another one', () => {
		expect(newsText(over('song', [], { projectId: 'q' }), open)).toBe(
			'The song is ready. In “Harbour”.'
		);
	});

	it('says of a section that gets out of time that it does', () => {
		const slip = (id: string, slip: number | null) => ({
			id,
			outcome: { share: null, heard: null, slip }
		});
		const of = (songIds: string[], ...songs: ReturnType<typeof slip>[]) =>
			newsText(over('sections', ['s4'], { songIds }), { ...open, songs });
		expect(of(['a'], slip('a', 0.08))).toBe(
			'Chorus 2: a new take is ready. It gets out of time at its end: another take may hold the beat.'
		);
		expect(of(['a', 'b'], slip('a', -0.08), slip('b', 0.01))).toMatch(
			/2 takes are ready\. One of them gets out of time/
		);
		expect(of(['a'], slip('a', 0.01), slip('old', 0.3))).toBe('Chorus 2: a new take is ready.');
	});

	it('says why it didn’t work, and nothing of what the person stopped', () => {
		const failed = { status: 'failed', error: studioError('ended-early') };
		expect(newsText(over('sections', ['s4'], failed), open)).toMatch(
			/^Chorus 2, again: that didn’t work\. The music stopped/
		);
		expect(newsText(over('song', [], { status: 'cancelled' }), open)).toBeNull();
	});
});
