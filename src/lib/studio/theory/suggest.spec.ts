import { describe, expect, it } from 'vitest';
import { SECTION_KINDS, type SectionKind } from '../model';
import { BILLBOARD } from './billboard';
import { isChordName, parseChord } from './chords';
import { fromRoman, isDiatonic, KEYS, keyOf, romanOf } from './keys';
import { PROGRESSIONS } from './progressions';
import { contextAt, plainRoman, suggestChords, type SuggestContext } from './suggest';

const ask = (key: string, before: string, more: Partial<SuggestContext> = {}) => {
	const chords = before.split(' ').filter(Boolean);
	return suggestChords({
		key: keyOf(key),
		kind: 'verse',
		before: chords,
		bar: chords.length,
		bars: 8,
		...more
	});
};
const chords = (list: { chord: string }[]) => list.map((s) => s.chord);

/** How much rather one chord than another is offered in C. */
const weight = (chord: string, than: string, before: string, more: Partial<SuggestContext>) => {
	const { safe } = ask('C', before, more);
	const score = (name: string) => safe.find((s) => s.chord === name)!.score;
	return score(chord) / score(than);
};

describe('the Billboard table', () => {
	it('is roman numerals with shares that add up to no more than all', () => {
		for (const mode of ['major', 'minor'] as const)
			for (const rows of Object.values(BILLBOARD[mode]))
				for (const [context, row] of Object.entries(rows)) {
					const words = row!.split(' ');
					const shares = words.filter((_, i) => i % 2).map(Number);
					expect(shares.length, context).toBe(words.length / 2);
					expect(
						shares.reduce((a, b) => a + b, 0),
						context
					).toBeLessThanOrEqual(103);
					for (const roman of words.filter((_, i) => i % 2 === 0))
						expect(fromRoman(roman, keyOf('C')), `${context}: ${roman}`).not.toBeNull();
				}
	});

	it('knows how verses and bridges begin', () => {
		expect(BILLBOARD.major.start.verse).toMatch(/^I /);
		expect(BILLBOARD.major.start.bridge).toMatch(/^IV /);
		expect(BILLBOARD.minor.start.verse).toMatch(/^i /);
	});
});

describe('what could come next', () => {
	it('begins a verse at home and a bridge away from it', () => {
		expect(chords(ask('C', '').safe)[0]).toBe('C');
		expect(chords(ask('Am', '').safe)[0]).toBe('Am');
		expect(chords(ask('C', '', { kind: 'bridge' }).safe)[0]).toBe('F');
	});

	it('goes on with a progression everybody knows, and says which', () => {
		const [first] = ask('D', 'D A Bm', { kind: 'chorus' }).safe;
		expect(first).toMatchObject({ chord: 'G', reason: 'known', progression: 'four-chords' });
		const minor = ask('Am', 'Am F C', { kind: 'chorus' }).safe[0];
		expect(minor).toMatchObject({ chord: 'G', progression: 'minor-four-chords' });
		for (const list of Object.values(ask('C', 'C G')))
			for (const s of list)
				if (s.progression) expect(PROGRESSIONS.map((p) => p.id)).toContain(s.progression);
	});

	it('knows newer habits than the charts, and those of the section', () => {
		// On the charts Dm after C and G went back to G
		expect(ask('C', 'C G Dm').safe[0]).toMatchObject({ chord: 'F', progression: 'acoustic-rain' });
		// Dm F G builds up to a chorus
		expect(weight('F', 'G', 'Dm', { kind: 'pre-chorus' })).toBeGreaterThan(
			weight('F', 'G', 'Dm', { kind: 'verse' })
		);
	});

	it('breathes at the end of four bars and looks ahead at the end of the section', () => {
		expect(weight('G', 'Am', 'F C', { bar: 3 })).toBeGreaterThan(
			weight('G', 'Am', 'F C', { bar: 2 })
		);
		expect(weight('Dm', 'F', 'C', { bar: 7, next: 'G' })).toBeGreaterThan(
			weight('Dm', 'F', 'C', { bar: 7 })
		);
	});

	it('leads a tension where it wants to go', () => {
		expect(ask('C', 'C E7').safe[0]).toMatchObject({ chord: 'Am', reason: 'resolves' });
		expect(ask('C', 'C A7').safe[0]).toMatchObject({ chord: 'Dm', reason: 'resolves' });
		expect(ask('Am', 'Dm E7').safe[0]).toMatchObject({ chord: 'Am', reason: 'resolves' });
		expect(ask('Eb', 'Eb Bbsus4').safe[0]).toMatchObject({ chord: 'Bb', reason: 'resolves' });
	});

	it('ends each section as its kind ends', () => {
		const last = { bar: 3, bars: 4 };
		expect(ask('C', 'Dm F', { kind: 'pre-chorus', ...last }).safe[0]).toMatchObject({
			chord: 'G',
			reason: 'opens'
		});
		expect(ask('C', 'F G', { kind: 'outro', ...last }).safe[0]).toMatchObject({
			chord: 'C',
			reason: 'ending'
		});
		expect(ask('Am', 'Dm E', { kind: 'outro', ...last }).safe[0]).toMatchObject({
			chord: 'Am',
			reason: 'ending'
		});
		// Elsewhere these three would ask for an F
		expect(ask('C', 'C G Am', { kind: 'outro', ...last }).safe[0].chord).toBe('C');
		expect(ask('C', 'C G Am', { kind: 'outro' }).safe[0].chord).toBe('F');
		// In the middle the same chords go on otherwise
		expect(ask('C', 'Dm F', { kind: 'pre-chorus', bar: 1, bars: 4 }).safe[0].reason).not.toBe(
			'opens'
		);
	});

	it('looks at what comes after the place', () => {
		// Dm goes to G more often than Em does
		expect(weight('Dm', 'Em', 'Am', { bar: 1, after: 'G' })).toBeGreaterThan(
			weight('Dm', 'Em', 'Am', { bar: 1 }) * 1.5
		);
		const { colourful } = ask('C', 'C', { bar: 1, after: 'Am' });
		expect(chords(colourful).slice(0, 2).sort()).toEqual(['E7', 'G/B']);
		expect(colourful.find((s) => s.chord === 'E7')).toMatchObject({
			reason: 'leads-to',
			toward: 'Am'
		});
		const lonely = ask('C', 'C', { bar: 1 }).colourful;
		expect(chords(lonely)[0]).not.toBe('E7');
	});

	it('never offers the chord that is already there, or one twice', () => {
		for (const before of ['', 'C', 'C G', 'C G Am F', 'F G7', 'Bdim'])
			for (const after of ['', 'F', 'Am']) {
				const all = Object.values(ask('C', before, { after })).flatMap(chords);
				expect(new Set(all).size).toBe(all.length);
				expect(all).not.toContain(before.split(' ').at(-1) || '-');
				if (after) expect(all).not.toContain(after);
			}
	});

	it('knows the chord that is there by its other name too', () => {
		const all = (more: Partial<SuggestContext>) =>
			Object.values(ask('F', 'F', { ...more })).flatMap(chords);
		expect(all({ before: ['F', 'Dm'] })).toContain('Bb');
		expect(all({ before: ['F', 'A#'] })).not.toContain('Bb');
		expect(all({ after: 'A#' })).not.toContain('Bb');
	});

	it('gives chords the model reads for every key, section and place', () => {
		for (const key of KEYS)
			for (const kind of SECTION_KINDS)
				for (const [before, bar] of [
					[[], 0],
					[[fromRoman('IV', key)!], 1],
					[['', 'N.C.'], 7]
				] as [string[], number][]) {
					const r = suggestChords({ key, kind, before, bar, bars: 8 });
					expect(r.safe.length).toBeGreaterThanOrEqual(4);
					expect(r.colourful.length).toBeGreaterThanOrEqual(4);
					expect(r.bold.length).toBeGreaterThanOrEqual(3);
					for (const s of [...r.safe, ...r.colourful, ...r.bold]) {
						expect(isChordName(s.chord), `${key.name} ${s.chord}`).toBe(true);
						expect(parseChord(fromRoman(s.roman, key)!)).toEqual(parseChord(s.chord));
						expect(Number.isFinite(s.score) && s.score > 0).toBe(true);
					}
					// Safe means the key's own chords, with the major V that minor songs use
					for (const s of r.safe)
						expect(isDiatonic(s.chord, key) || (key.mode === 'minor' && s.roman === 'V')).toBe(
							true
						);
				}
	});

	it('answers the same question the same way, in order of score', () => {
		const first = ask('G', 'G D');
		expect(ask('G', 'G D')).toEqual(first);
		for (const list of Object.values(first))
			expect(list.map((s) => s.score)).toEqual(list.map((s) => s.score).sort((a, b) => b - a));
	});

	it('gives the same advice in another key', () => {
		const roman = (key: string, before: string) =>
			ask(key, before).safe.map((s) => [s.roman, s.reason, s.score]);
		expect(roman('Eb', 'Eb Bb Cm')).toEqual(roman('E', 'E B C#m'));
	});
});

describe('the place in a song', () => {
	const section = (kind: SectionKind, bars: number, row: string) => ({
		kind,
		bars,
		chords: row
			.split(' ')
			.filter(Boolean)
			.map((chord) => ({ chord: chord === '-' ? '' : chord, beats: 4 }))
	});
	const song = {
		key: 'C',
		meter: { beats: 4, unit: 4 } as const,
		sections: [section('verse', 4, 'C G Am -'), section('chorus', 4, 'F G C C')]
	};

	it('sees what is before, after and in the next section', () => {
		expect(contextAt(song, 0, 4)).toMatchObject({
			kind: 'verse',
			before: ['C'],
			after: 'Am',
			bar: 1,
			bars: 4,
			next: 'F'
		});
		expect(contextAt(song, 0, 12)).toMatchObject({
			before: ['C', 'G', 'Am'],
			after: '',
			bar: 3
		});
		expect(contextAt(song, 1, 0)).toMatchObject({ before: [], after: 'G', next: '' });
		expect(contextAt(song, 1, 0).key.name).toBe('C');
	});

	it('has the chord before it when it lies in the middle of a long one', () => {
		const long = { ...section('verse', 4, ''), chords: [{ chord: 'C', beats: 8 }] };
		long.chords.push({ chord: 'G', beats: 8 });
		const at = (beat: number) => contextAt({ ...song, sections: [long] }, 0, beat);
		expect(at(4)).toMatchObject({ before: ['C'], after: 'G', bar: 1 });
		expect(at(12)).toMatchObject({ before: ['C', 'G'], after: '', bar: 3 });
		expect(at(0)).toMatchObject({ before: [], after: 'G' });
		expect(chords(suggestChords(at(4)).safe)).not.toContain('C');
	});

	it('leads into the next section from the last bar', () => {
		const { safe } = suggestChords(contextAt(song, 0, 12));
		expect(chords(safe)).not.toContain('Am');
		expect(safe.length).toBeGreaterThan(3);
	});
});

describe('comparing chords', () => {
	it('leaves out all but the triad', () => {
		expect(
			['V7sus4', 'viiø7', '#iv°7', 'I/3', 'bVIImaj7', 'I+', 'i(maj7)'].map(plainRoman)
		).toEqual(['V', 'vii°', '#iv°', 'I', 'bVII', 'I+', 'i']);
		expect(plainRoman(romanOf('Dm7', keyOf('C'))!)).toBe('ii');
	});
});
