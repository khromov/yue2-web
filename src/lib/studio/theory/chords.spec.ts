import { describe, expect, it } from 'vitest';
import {
	bassClass,
	chordClasses,
	chordName,
	chordPitches,
	chordTones,
	isChordName,
	nearestChord,
	parseChord,
	prettyChord,
	QUALITIES,
	spellBass,
	type Quality
} from './chords';
import { noteClass } from './notes';

/** Semitones above the root, written down apart from the code. */
const SEMITONES: Record<Quality, number[]> = {
	'': [0, 4, 7],
	m: [0, 3, 7],
	dim: [0, 3, 6],
	aug: [0, 4, 8],
	'7': [0, 4, 7, 10],
	maj7: [0, 4, 7, 11],
	m7: [0, 3, 7, 10],
	dim7: [0, 3, 6, 9],
	m7b5: [0, 3, 6, 10],
	sus4: [0, 5, 7],
	sus2: [0, 2, 7],
	'6': [0, 4, 7, 9],
	m6: [0, 3, 7, 9],
	'7sus4': [0, 5, 7, 10],
	'm(maj7)': [0, 3, 7, 11]
};
const ROOTS = [...'ABCDEFG'].flatMap((n) => [n, `${n}#`, `${n}b`]);

describe('chords', () => {
	it('has the fifteen qualities, once each', () => {
		expect([...QUALITIES].sort()).toEqual(Object.keys(SEMITONES).sort());
	});

	it('reads and prints every quality on every root, with and without another bass', () => {
		for (const root of ROOTS)
			for (const quality of QUALITIES) {
				const name = root + quality;
				expect(parseChord(name), name).toEqual({ root, quality, bass: null });
				expect(isChordName(name), name).toBe(true);
				expect(isChordName(`${name}/${root === 'D' ? 'E' : 'D'}`), name).toBe(true);
			}
	});

	it('knows the notes of every quality on every root', () => {
		for (const root of ROOTS)
			for (const quality of QUALITIES) {
				const chord = parseChord(root + quality)!;
				const above = SEMITONES[quality].map((s) => (noteClass(root)! + s) % 12);
				expect(chordClasses(chord), root + quality).toEqual(above);
				const pitches = chordPitches(chord, 48);
				expect(
					pitches.map((p) => p - pitches[0]),
					root + quality
				).toEqual(SEMITONES[quality]);
				expect(pitches[0]).toBeGreaterThanOrEqual(48);
				expect(pitches[0]).toBeLessThan(60);
			}
	});

	it('writes its tones in thirds', () => {
		const tones = (name: string) => chordTones(parseChord(name)!).join(' ');
		expect(tones('Am7')).toBe('A C E G');
		expect(tones('Ebm')).toBe('Eb Gb Bb');
		expect(tones('E')).toBe('E G# B');
		expect(tones('F#maj7')).toBe('F# A# C# E#');
		expect(tones('Bdim7')).toBe('B D F Ab');
		expect(tones('Dsus4')).toBe('D G A');
	});

	it("takes people's spellings for the model's", () => {
		const own = (text: string) => {
			const c = parseChord(text);
			return c && chordName(c);
		};
		expect(own('Amin7')).toBe('Am7');
		expect(own('A-7')).toBe('Am7');
		expect(own('B♭Δ')).toBe('Bbmaj7');
		expect(own('CM7')).toBe('Cmaj7');
		expect(own('Cm7')).toBe('Cm7');
		expect(own('F♯ø')).toBe('F#m7b5');
		expect(own('G+')).toBe('Gaug');
		expect(own('Bo7')).toBe('Bdim7');
		expect(own('Esus')).toBe('Esus4');
		expect(own('CmM7')).toBe('Cm(maj7)');
		expect(own('bbm')).toBe('Bbm');
		expect(own('Hm7')).toBe('Bm7');
		expect(own(' C / E ')).toBe('C/E');
		// The root in the bass says nothing
		expect(own('C/C')).toBe('C');
		expect(own('C#/Db')).toBe('C#');
		expect(own('F##m')).toBe('Gm');
	});

	it('does not take words, notes and other chords for one of the fifteen', () => {
		for (const no of ['', 'N.C.', 'verse', 'C9', 'Cadd9', 'X7', 'C/H7', 'Cmm', 'dim'])
			expect(parseChord(no), no).toBeNull();
		expect(isChordName('Amin')).toBe(false);
	});

	it('finds the nearest chord the model knows', () => {
		const near = (text: string) => {
			const n = nearestChord(text);
			return n && (n.exact ? '=' : '~') + chordName(n.chord);
		};
		expect(near('Am7')).toBe('=Am7');
		expect(near('C9')).toBe('~C7');
		expect(near('C7(b9)')).toBe('~C7');
		expect(near('Cmaj9')).toBe('~Cmaj7');
		expect(near('Dm11')).toBe('~Dm7');
		expect(near('Dm9b5')).toBe('~Dm7b5');
		expect(near('Gadd9/B')).toBe('~G/B');
		expect(near('C5')).toBe('~C');
		expect(near('C6/9')).toBe('~C6');
		expect(near('G9sus4')).toBe('~G7sus4');
		expect(near('G11')).toBe('~G7sus4');
		expect(near('F#mMaj9')).toBe('~F#m(maj7)');
		expect(near('Eaug7')).toBe('~E7');
		expect(near('hello')).toBeNull();
		expect(near('')).toBeNull();
	});

	it('knows the bass and its best name', () => {
		expect(bassClass(parseChord('C/E')!)).toBe(4);
		expect(bassClass(parseChord('C')!)).toBe(0);
		expect(spellBass('D', '', 'Gb')).toBe('F#');
		expect(spellBass('F', '', 'G')).toBe('G');
	});

	it('shows real flats and sharps to people', () => {
		expect(prettyChord('Bbm7b5')).toBe('B♭m7♭5');
		expect(prettyChord('F#7/A#')).toBe('F♯7/A♯');
		expect(prettyChord('Cmaj7')).toBe('Cmaj7');
	});
});
