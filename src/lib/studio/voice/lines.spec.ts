import { describe, expect, it } from 'vitest';
import type { Note, Section } from '../model';
import { starterProject } from '../state/starter';
import { guideTunes } from '../theory/tune';
import { linesOf, sexOf } from './lines';
import type { Way } from './types';

const starter = starterProject();
const tunes = guideTunes(starter, 1);
const of = (way: Way, song = starter, notes: readonly (readonly Note[])[] = tunes) =>
	linesOf(song, notes, way);
/** The song with one section changed. */
const withSection = (at: number, change: Partial<Section>) => ({
	...starter,
	sections: starter.sections.map((s, i) => (i === at ? { ...s, ...change } : s))
});
const changed = (a: ReturnType<typeof of>, b: ReturnType<typeof of>) =>
	b.filter((l) => !a.some((x) => x.key === l.key)).map((l) => l.line.text.trim());

describe('linesOf', () => {
	it('has every line of the starter song at its first note, with its words and notes', () => {
		const lines = of('sing');
		expect(lines).toHaveLength(16);
		const [first] = lines;
		expect(first.line.text).toBe('The last bus hums along the bay');
		expect(first.line.words.map((w) => first.line.text.slice(w.from, w.to))).toEqual(
			'The last bus hums along the bay'.split(' ')
		);
		for (const l of lines) {
			expect(l.line.notes[0].at).toBe(0);
			expect(l.line.notes.length).toBeGreaterThan(4);
			// in quarter notes in the song, in seconds for the voice
			expect(l.line.room).toBeCloseTo((l.length * 60) / starter.tempo, 2);
			expect(l.line.octave).toBe(-12);
		}
	});

	it('makes a chorus once, however often it comes', () => {
		const lines = of('read');
		const keys = (id: string) => lines.filter((l) => l.sectionId === id).map((l) => l.key);
		const choruses = starter.sections.filter((s) => s.kind === 'chorus');
		expect(choruses).toHaveLength(2);
		expect(keys(choruses[1].id)).toEqual(keys(choruses[0].id));
		// and another verse is another verse
		expect(new Set(lines.map((l) => l.key)).size).toBeLessThan(lines.length);
	});

	it('makes only what an edit touches again', () => {
		const before = of('read');
		const [, verse] = starter.sections;
		const lyrics = verse.lyrics.replace('my coat', 'my hat');
		// the tune stays: only a line has another word
		expect(changed(before, of('read', withSection(1, { lyrics })))).toEqual([
			'I keep your letter in my hat'
		]);
		// the last chord of a verse is under its last line only
		const chords = verse.chords.map((c, i, all) =>
			i === all.length - 1 ? { ...c, chord: 'Dm' } : c
		);
		expect(changed(before, of('read', withSection(1, { chords })))).toEqual([
			'A paper moon, a paper boat'
		]);
		// one who sings goes by the tune and not by the chords, and one who reads the other way round
		expect(changed(of('sing'), of('sing', withSection(1, { chords })))).toEqual([]);
		const higher = tunes.map((t, i) =>
			i === 1 ? t.map((n, k) => (k ? n : { ...n, pitch: n.pitch + 1 })) : t
		);
		expect(changed(before, of('read', starter, higher))).toEqual([]);
		expect(changed(of('sing'), of('sing', starter, higher))).toEqual([
			'The last bus hums along the bay'
		]);
		// another tempo is another length of everything
		expect(changed(before, of('read', { ...starter, tempo: 90 }))).toHaveLength(16);
		// and a moved section is no change at all
		const { sections } = starter;
		const moved = {
			...starter,
			sections: [sections[2], sections[0], sections[1], ...sections.slice(3)]
		};
		const order = [tunes[2], tunes[0], tunes[1], ...tunes.slice(3)];
		expect(changed(before, of('read', moved, order))).toEqual([]);
	});

	it('leaves out what is in brackets, and tags, without moving the rest', () => {
		const lyrics = '[softly] Stay (stay with me) tonight\nCome (oh) home';
		const [first, second] = of('read', withSection(1, { lyrics }), [[], [], [], [], [], []]);
		expect(first.line.text).toBe('         Stay                tonight');
		expect(first.line.words.map((w) => lyrics.slice(w.from, w.to))).toEqual(['Stay', 'tonight']);
		expect(second.line.text).toBe('Come      home');
		// a section that is all in brackets is sung
		const aside = of('read', withSection(1, { lyrics: '(ooh la la)' }), []);
		expect(aside[0].line.text).toBe(' ooh la la ');
	});

	it('goes by the bars where a section has no tune', () => {
		const lines = of('read', starter, []).filter((l) => l.sectionId === starter.sections[1].id);
		expect(lines).toHaveLength(4);
		expect(lines.every((l) => l.line.notes.length === 0 && l.line.room > 2)).toBe(true);
		expect(lines.map((l) => l.start)).toEqual([...lines.map((l) => l.start)].sort((a, b) => a - b));
	});

	it('knows the language of each line', () => {
		const lyrics = 'Сонце сходить над рікою\nThe river runs below';
		const lines = of('read', withSection(1, { lyrics }), []);
		expect(lines.filter((l) => l.sectionId === starter.sections[1].id).map((l) => l.lang)).toEqual([
			'uk',
			'en'
		]);
	});
});

it('is the voice the style line asks for', () => {
	expect(sexOf('indie pop, warm female vocal')).toBe('woman');
	expect(sexOf('folk, male vocals, guitar')).toBe('man');
	expect(sexOf('synth pop')).toBe('woman');
});
