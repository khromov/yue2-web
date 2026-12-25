import { describe, expect, it } from 'vitest';
import type { Section } from '../model';
import { checkScore, checkSections, levelOf, type Problem } from './check';

const HEAD = `X:1
T:
M:4/4
L:1/16
Q:1/4=100
V: Vocal clef=treble name="Vocal Melody" snm="Vocal"
V: Ins clef=treble name="Ins Melody" snm="Inst."
K:Am
`;
const GOOD = `${HEAD}% verse
V: Vocal
"Am"A8^G8|"F"A16-|"F"A8z8|
V: Ins
Z3|
`;
/** The one problem of the good score with one piece of it changed. */
const only = (from: string, to: string): Problem => {
	expect(GOOD).toContain(from);
	const found = checkScore(GOOD.replace(from, to));
	expect(found.map((p) => p.code)).toHaveLength(1);
	return found[0];
};

describe('checking a score', () => {
	it('has nothing to say about a good one', () => {
		expect(checkScore(GOOD)).toEqual([]);
	});

	it('says what is wrong with a bar, where, and by how much', () => {
		expect(only('"Am"A8^G8', '"Am"A8^G6')).toEqual({
			code: 'bar-short',
			line: 11,
			column: 10,
			voice: 'vocal',
			bar: 0,
			params: { has: 14, wants: 16 }
		});
		expect(only('^G8|', '^G12|')).toMatchObject({
			code: 'bar-long',
			params: { has: 20, wants: 16 }
		});
		expect(only('Z3|', 'Z2|')).toMatchObject({
			code: 'bar-count',
			params: { vocal: 3, ins: 2 }
		});
	});

	it.each([
		['A8z8', 'A4-Az11', 'length', { length: '11' }, 11],
		['"Am"', '"Am9"', 'chord-unknown', { chord: 'Am9', nearest: 'Am7' }, 11],
		['"Am"', '"?"', 'chord-unknown', { chord: '?' }, 11],
		['A16-', 'A16-|"F"B16-', 'tie-pitch', {}, 11],
		['^G8|', '^G8||', 'barline', { found: '||' }, 11],
		['Z3|', '"C"z16|Z2|', 'chord-in-ins', { chord: 'C' }, 13],
		['A8^G8', 'A8!^G8', 'token', { found: '!^' }, 11],
		['% verse', '% wherever', 'section-unknown', { label: 'wherever' }, 9],
		['K:Am', 'K:G#', 'key-unknown', { key: 'G#', nearest: 'Ab' }, 8],
		['M:4/4', 'M:four', 'field-bad', { field: 'M', value: 'four' }, 3],
		['Q:1/4=100\n', '', 'field-missing', { field: 'Q' }, 13],
		['T:', 'T:My song', 'head', { expected: 'T:' }, 2],
		[
			'snm="Inst."',
			'snm="I"',
			'head',
			{ expected: 'V: Ins clef=treble name="Ins Melody" snm="Inst."' },
			7
		]
	])('turns %j into %j: %s', (from, to, code, params, line) => {
		const found = checkScore(GOOD.replace(from, to));
		expect(found.find((p) => p.code === code)).toMatchObject({ params, line });
	});

	it('sees a tie that leads nowhere', () => {
		expect(only('A8z8|', 'A16-|')).toMatchObject({ code: 'tie-open', params: { voice: 'vocal' } });
		expect(only('"F"A8z8|', 'z16|')).toMatchObject({ code: 'tie-rest', bar: 2 });
	});

	it('sees a line that ends too soon or holds too much', () => {
		expect(only('Z3|\n', 'Z2|z16')).toMatchObject({ code: 'line-end', line: 13 });
		expect(only('Z3|\n', 'Z3')).toMatchObject({ code: 'line-end', line: 13 });
		const long = GOOD.replace('A8z8|', 'A8z8|"F"z16|"F"z16|').replace('Z3', 'Z5');
		expect(checkScore(long).map((p) => [p.code, p.params])).toEqual([
			['group-long', { bars: 5, most: 4 }],
			['group-long', { bars: 5, most: 4 }]
		]);
	});

	it('sees a voice that is misspelt, and reads it as the one whose turn it is', () => {
		expect(only('\nV: Ins\n', '\nV: Isn\n')).toMatchObject({
			code: 'voice-unknown',
			line: 12,
			params: { name: 'Isn', voice: 'ins' }
		});
		expect(only('\nV: Vocal\n', '\nV: Voal\n')).toMatchObject({
			code: 'voice-unknown',
			params: { name: 'Voal', voice: 'vocal' }
		});
		expect(only('\nV: Ins\n', '\nV:Inst\n')).toMatchObject({
			code: 'head',
			line: 12,
			params: { expected: 'V: Ins' }
		});
	});

	it('sees what stands on the wrong line or is no music at all', () => {
		const two = GOOD + GOOD.slice(HEAD.length).replace('% verse', '% chorus');
		expect(checkScore(two)).toEqual([]);
		expect(checkScore(two.replace('Z3|\n% chorus', 'Z3|% chorus'))).toEqual([
			{
				code: 'line-joined',
				line: 13,
				column: 4,
				voice: 'ins',
				bar: 3,
				params: { found: '% chorus' }
			}
		]);
		expect(
			checkScore(two.replace('% chorus\n', '% chorus')).map((p) => [p.code, p.column])
		).toEqual([['line-joined', 9]]);
		// Columns are those of the whole line, in its second part too
		const slip = two.replace('% chorus\nV: Vocal', '% chorusV: Voal');
		expect(checkScore(slip).map((p) => [p.code, p.line, p.column])).toEqual([
			['line-joined', 14, 9],
			['voice-unknown', 14, 9]
		]);
		expect(checkScore(two.replace('% chorus', '%'))).toMatchObject([
			{ code: 'token', line: 14, params: { found: '%' } }
		]);
		expect(only('Z3|', 'Z3|% slowly')).toMatchObject({
			code: 'token',
			column: 4,
			params: { found: '% slowly' }
		});
		expect(only('"Am"', '"^slowly""Am"')).toMatchObject({
			code: 'token',
			params: { found: '"^slowly"' }
		});
	});

	it('sees a group that lacks a voice', () => {
		const rest = GOOD.slice(HEAD.length);
		expect(checkScore(`${HEAD}% intro\nV: Ins\nZ2|\n${rest}`)).toMatchObject([
			{ code: 'bar-count', line: 11, params: { vocal: 0, ins: 2 } }
		]);
		expect(checkScore(`${GOOD}% chorus\nV: Vocal\nZ2|\n${rest}`)).toMatchObject([
			{ code: 'bar-count', line: 16, params: { vocal: 2, ins: 0 } }
		]);
	});

	it('passes over what makes no difference', () => {
		const loose = GOOD.replace('% verse', '\n% verse  ').replace('Z3|', 'Z3|  \n\n');
		expect(checkScore(loose)).toEqual([]);
	});

	it('sees a key or meter that only one voice changes', () => {
		expect(only('V: Vocal\n"Am"', 'V: Vocal\nK:C\n"Am"')).toMatchObject({
			code: 'voices-differ',
			params: { field: 'K' }
		});
	});

	it('tells what must be mended from what may stay', () => {
		expect(levelOf(only('% verse', '% wherever'))).toBe('warning');
		expect(levelOf(only('Z3|', 'Z2|'))).toBe('error');
	});
});

describe('checking the sections of a project', () => {
	const section = (more: Partial<Section>): Section => ({
		id: 'a',
		kind: 'verse',
		bars: 2,
		chords: [
			{ chord: 'Am', beats: 4 },
			{ chord: 'F', beats: 4 }
		],
		lyrics: '',
		melody: [],
		strength: null,
		...more
	});
	const song = (...sections: Section[]) => ({
		tempo: 100,
		meter: { beats: 4, unit: 4 } as const,
		key: 'Am',
		sections
	});
	const found = (more: Partial<Section>) => checkSections(song(section({}), section(more)));
	const note = (start: number, length: number) => ({ start, length, pitch: 60, velocity: 1 });

	it('is quiet about good ones, also without any chords', () => {
		expect(checkSections(song(section({}), section({ chords: [] })))).toEqual([]);
	});

	it('finds chords that do not fit their bars', () => {
		expect(found({ bars: 3 })).toEqual([
			{
				code: 'chords-short',
				line: 0,
				column: 0,
				section: 1,
				beat: 8,
				params: { has: 8, wants: 12 }
			}
		]);
		expect(found({ bars: 1 })).toMatchObject([{ code: 'chords-long', section: 1 }]);
		expect(found({ bars: 0 })).toMatchObject([{ code: 'section-bars' }]);
	});

	it('finds chords the model has no name for', () => {
		const chords = [
			{ chord: 'Am', beats: 4 },
			{ chord: 'F9', beats: 4 }
		];
		expect(found({ chords })).toMatchObject([
			{ code: 'chord-unknown', section: 1, beat: 4, params: { chord: 'F9', nearest: 'F7' } }
		]);
		// None is near: it is left out, and there is no word of another
		const [none] = found({ chords: [{ chord: 'what', beats: 8 }] });
		expect(none.params).toEqual({ chord: 'what' });
	});

	it('finds notes that would be lost', () => {
		expect(found({ melody: [note(2, 1), note(0, 2.5), note(8, 1)] })).toMatchObject([
			{ code: 'notes-overlap', beat: 2 },
			{ code: 'note-outside', beat: 8 }
		]);
	});

	it('finds notes too close for the grid, of which one is lost', () => {
		expect(found({ melody: [note(0, 0.06), note(0.07, 3.9)] })).toMatchObject([
			{ code: 'notes-overlap', beat: 0.07 }
		]);
		expect(found({ melody: [note(0, 0.06), note(0.2, 3.8)] })).toEqual([]);
		// One that is over before the section begins is in nobody's way
		expect(found({ melody: [note(-1, 0.5), note(0, 1)] })).toMatchObject([
			{ code: 'note-outside', beat: -1 }
		]);
		// In 6/8 the grid is finer
		const song68 = {
			...song(section({ bars: 1, chords: [] })),
			meter: { beats: 6, unit: 8 } as const
		};
		song68.sections[0].melody = [note(0, 0.06), note(0.07, 2)];
		expect(checkSections(song68)).toEqual([]);
	});

	it('looks at the song as a whole', () => {
		expect(checkSections({ ...song(), key: 'D#', tempo: 400 }).map((p) => p.code)).toEqual([
			'key-unknown',
			'tempo',
			'no-sections'
		]);
	});
});
