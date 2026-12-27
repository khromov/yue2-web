import { describe, expect, it } from 'vitest';
import { measureLyrics } from '../../lyrics/meter';
import type { Section } from '../../model';
import { newSection } from '../../make/sections';
import { parted, piecesOf, rowsOf, verdictOf } from './gutter';

const FOUR = { beats: 4, unit: 4 } as const;
const verse = (lyrics: string, bars = 8, over: Partial<Section> = {}): Section =>
	newSection('verse', bars, FOUR, { lyrics, ...over });
const measure = (s: Section) =>
	measureLyrics({ sections: [s], meter: FOUR, tempo: 100, style: 'English, pop' }).sections[0];
const rows = (s: Section) => rowsOf(s.lyrics, measure(s));

const LINES = [
	'The last bus hums along the bay',
	'The window turns the town to grey',
	'I keep your letter in my coat',
	'A paper moon, a paper boat'
];

describe('piecesOf', () => {
	it('parts asides and tags from what is sung', () => {
		expect(piecesOf('Hold on (hold on) now')).toEqual([
			{ text: 'Hold on ', kind: 'sung' },
			{ text: '(hold on)', kind: 'aside' },
			{ text: ' now', kind: 'sung' }
		]);
		expect(piecesOf('[Verse]')).toEqual([{ text: '[Verse]', kind: 'tag' }]);
		expect(piecesOf('la la) now', true).map((p) => p.kind)).toEqual(['aside', 'sung']);
		expect(piecesOf('')).toEqual([]);
	});

	it('loses no character', () => {
		for (const text of ['a [b (c] d) e', '((x) y)', '[open', 'closed]) (', '💿 (é)'])
			expect(
				piecesOf(text)
					.map((p) => p.text)
					.join('')
			).toBe(text);
	});
});

describe('rowsOf', () => {
	it('says nothing of lines that go together', () => {
		const found = rows(verse(LINES.join('\n')));
		expect(found.map((r) => r.sung)).toEqual([8, 8, 8, 8]);
		expect(found.every((r) => r.note === null && r.parts === null)).toBe(true);
	});

	it('counts a long line’s syllables too many, and parts it', () => {
		const long = 'I keep your letter folded in my coat, and I read it every morning on the way';
		const found = rows(verse([...LINES.slice(0, 2), long, LINES[3]].join('\n'), 16));
		expect(found[2].note).toMatchObject({ what: 'more', strong: true });
		expect(found[2].note!.by).toBe(found[2].sung! - 8);
		expect(found[2].parts?.join(' ').toLowerCase()).toBe(long.toLowerCase());
		expect(found[0].note).toBeNull();
	});

	it('counts what a short one lacks', () => {
		expect(rows(verse([...LINES, 'I know'].join('\n'))).at(-1)!.note).toEqual({
			what: 'fewer',
			by: 6,
			strong: true
		});
	});

	it('keeps brackets apart and leaves empty rows without a number', () => {
		const found = rows(verse(`${LINES.join('\n')}\n\n(ooh, ooh)`));
		expect(found[4]).toMatchObject({ pieces: [], sung: null, note: null });
		expect(found[5]).toMatchObject({ sung: 0, aside: 2, note: null });
	});
});

describe('verdictOf', () => {
	const verdict = (s: Section) => verdictOf(measure(s).fit!);

	it('fits, has room, or is too much, with the bars that would do', () => {
		expect(verdict(verse(LINES.join('\n')))).toEqual({ code: 'fits' });
		const much = verdict(verse([...LINES, ...LINES, ...LINES].join('\n'), 4));
		expect(much.code).toBe('too-much');
		expect(much).toHaveProperty('bars');
		expect((much as { bars: number }).bars).toBeGreaterThan(8);
		expect(verdict(verse('Oh my', 32)).code).toBe('roomy');
	});

	it('goes by the tune where there is one', () => {
		const notes = (count: number) =>
			Array.from({ length: count }, (_, i) => ({
				start: i * 0.5,
				length: 0.5,
				pitch: 60,
				velocity: 1
			}));
		expect(verdict(verse(LINES.join('\n'), 8, { melody: notes(9) })).code).toBe('few-notes');
		expect(verdict(verse('Oh my', 8, { melody: notes(40) })).code).toBe('many-notes');
	});
});

it('puts a line on two rows', () => {
	expect(parted('a\nb c\nd', 1, ['b', 'c'])).toBe('a\nb\nc\nd');
});
