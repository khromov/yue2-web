import { afterEach, describe, expect, it } from 'vitest';
import { setLocale } from '../../../i18n/i18n.svelte';
import type { SectionKind } from '../../model';
import { placeName, runName, sectionName, sectionNames, songName, trackNames } from './names';

const form = (...kinds: SectionKind[]) => kinds.map((kind, i) => ({ id: `s${i}`, kind }));
const song = form('intro', 'verse', 'chorus', 'verse', 'chorus', 'outro');

afterEach(() => setLocale('en'));

describe('names of sections', () => {
	it('number those of a kind, and leave a single one alone', () => {
		const names = ['Intro', 'Verse 1', 'Chorus 1', 'Verse 2', 'Chorus 2', 'Outro'];
		expect(sectionNames(song)).toEqual(names);
		expect([sectionName(song, 3), sectionName(song, 9)]).toEqual(['Verse 2', '']);
	});

	it('name a run by its ends, whichever order its ids come in', () => {
		expect(runName(song, { first: 5, last: 5 })).toBe('Outro');
		expect(runName(song, { first: 1, last: 2 })).toBe('Verse 1 to Chorus 1');
		expect(placeName(song, ['s4', 's3'])).toBe('Verse 2 to Chorus 2');
		expect(placeName(song, ['gone'])).toBe('');
	});

	it('follow the language', () => {
		setLocale('sv');
		expect(runName(song, { first: 1, last: 2 })).toBe('Vers 1 till Refräng 1');
	});
});

it('names tracks by their own name, and counts only those without one', () => {
	const tracks = [
		{ id: 'a', kind: 'recording', name: '' },
		{ id: 'b', kind: 'recording', name: 'Harmony' },
		{ id: 'c', kind: 'recording', name: ' ' },
		{ id: 'd', kind: 'bass', name: '' }
	] as const;
	expect(trackNames(tracks)).toEqual({
		a: 'Recording 1',
		b: 'Harmony',
		c: 'Recording 2',
		d: 'Bass'
	});
});

it('has a word for a song without a name', () => {
	expect([songName({ name: ' ' }), songName({ name: 'Rain' })]).toEqual(['Untitled', 'Rain']);
});
