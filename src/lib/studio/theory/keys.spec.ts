import { describe, expect, it } from 'vitest';
import { bassClass, chordClasses, isChordName, parseChord, QUALITIES } from './chords';
import {
	commonKeys,
	diatonicChords,
	fromRoman,
	isDiatonic,
	KEYS,
	keyOf,
	parseKey,
	relativeKey,
	respellChord,
	romanOf,
	scaleNotes,
	spellInKey,
	transposeChord,
	transposeKey
} from './keys';
import { noteClass } from './notes';

/** The names a score's K: line may have (Ruach Studio's guide, "The Head"). */
const ACCEPTED =
	'C G D A E B F# C# F Bb Eb Ab Db Gb Cb Am Em Bm F#m C#m G#m D#m A#m Dm Gm Cm Fm Bbm Ebm Abm';

const names = (chords: { chord: string }[]) => chords.map((c) => c.chord).join(' ');

describe('keys', () => {
	it('are the thirty a score accepts, with their signatures', () => {
		expect(KEYS.map((k) => k.name).sort()).toEqual(ACCEPTED.split(' ').sort());
		const signature = (name: string) => keyOf(name).signature;
		expect(['C', 'Am', 'G', 'F', 'D#m', 'Cb', 'Abm', 'E'].map(signature)).toEqual([
			0, 0, 1, -1, 6, -7, -7, 4
		]);
	});

	it('are found under other names', () => {
		const name = (text: string) => parseKey(text)?.name ?? null;
		expect(name('A minor')).toBe('Am');
		expect(name('c major')).toBe('C');
		expect(name('b♭m')).toBe('Bbm');
		expect(name('Hm')).toBe('Bm');
		expect(name('D#')).toBe('Eb');
		expect(name('G# major')).toBe('Ab');
		expect(name('Dbm')).toBe('C#m');
		expect(['A Minor', 'F# MINOR', 'EMin', 'Bb Major', 'g Moll', 'CM', 'Cm'].map(name)).toEqual([
			'Am',
			'F#m',
			'Em',
			'Bb',
			'Gm',
			'C',
			'Cm'
		]);
		expect(['X', 'A Dorian', 'Cmm', 'C4'].map(name)).toEqual([null, null, null, null]);
		expect(name('')).toBeNull();
		expect(keyOf('nonsense').name).toBe('C');
	});

	it('come as twelve of each mode for a picker, the simpler name of two', () => {
		expect(
			commonKeys('major')
				.map((k) => k.name)
				.join(' ')
		).toBe('C Db D Eb E F F# G Ab A Bb B');
		expect(
			commonKeys('minor')
				.map((k) => k.name)
				.join(' ')
		).toBe('Cm C#m Dm D#m Em Fm F#m Gm G#m Am Bbm Bm');
	});

	it('move by semitones and to their relatives', () => {
		expect(transposeKey(keyOf('C'), 3).name).toBe('Eb');
		expect(transposeKey(keyOf('Am'), -2).name).toBe('Gm');
		expect(transposeKey(keyOf('Gb'), 0).name).toBe('Gb');
		for (const k of KEYS) {
			expect(relativeKey(relativeKey(k)).name).toBe(k.name);
			expect(relativeKey(k).signature).toBe(k.signature);
			expect(noteClass(transposeKey(k, 5).tonic)).toBe((noteClass(k.tonic)! + 5) % 12);
		}
		expect(relativeKey(keyOf('Eb')).name).toBe('Cm');
	});

	it('have seven notes with seven letters', () => {
		expect(scaleNotes(keyOf('Am')).join(' ')).toBe('A B C D E F G');
		expect(scaleNotes(keyOf('Eb')).join(' ')).toBe('Eb F G Ab Bb C D');
		for (const k of KEYS) expect(new Set(scaleNotes(k).map((n) => n[0])).size).toBe(7);
	});

	it('have their own chords', () => {
		expect(names(diatonicChords(keyOf('C')))).toBe('C Dm Em F G Am Bdim');
		expect(names(diatonicChords(keyOf('Am')))).toBe('Am Bdim C Dm Em F G');
		expect(names(diatonicChords(keyOf('D#m')))).toBe('D#m E#dim F# G#m A#m B C#');
		expect(names(diatonicChords(keyOf('Bb'), true))).toBe('Bbmaj7 Cm7 Dm7 Ebmaj7 F7 Gm7 Am7b5');
		for (const k of KEYS)
			for (const sevenths of [false, true])
				for (const { chord, roman } of diatonicChords(k, sevenths)) {
					expect(isChordName(chord), `${k.name} ${roman}`).toBe(true);
					expect(isDiatonic(chord, k), `${k.name} ${chord}`).toBe(true);
					expect(romanOf(chord, k)).toBe(roman);
				}
		expect(isDiatonic('E', keyOf('Am'))).toBe(false);
		expect(isDiatonic('C/Bb', keyOf('C'))).toBe(false);
	});

	it('spell a melody as the scores do', () => {
		expect(spellInKey(8, keyOf('Am'))).toBe('G#');
		expect(spellInKey(8, keyOf('Eb'))).toBe('Ab');
	});
});

describe('roman numerals', () => {
	it('say what a chord is in a key', () => {
		const inC = (name: string) => romanOf(name, keyOf('C'));
		expect(['C', 'Dm7', 'G7', 'Bdim', 'Bm7b5', 'Bb', 'Fm'].map(inC)).toEqual([
			'I',
			'ii7',
			'V7',
			'vii°',
			'viiø7',
			'bVII',
			'iv'
		]);
		expect(['C/E', 'F#dim7', 'Gsus4', 'Caug', 'Cm(maj7)'].map(inC)).toEqual([
			'I/3',
			'#iv°7',
			'Vsus4',
			'I+',
			'i(maj7)'
		]);
		expect(romanOf('F', keyOf('Am'))).toBe('bVI');
		expect(romanOf('', keyOf('C'))).toBeNull();
	});

	it('name chords with the letters of the key', () => {
		const chord = (roman: string, key: string) => fromRoman(roman, keyOf(key));
		expect(chord('bVI', 'C')).toBe('Ab');
		expect(chord('bVI', 'E')).toBe('C');
		expect(chord('III7', 'Eb')).toBe('G7');
		expect(chord('V/7', 'D')).toBe('A/C#');
		expect(chord('V', 'G#m')).toBe('D#');
		expect(chord('bVII', 'D#m')).toBe('C#');
		// Bbb and E# would be right on paper and wrong for anybody reading along
		expect(chord('bIII', 'Gb')).toBe('A');
		expect(chord('#i°7', 'E')).toBe('Fdim7');
		expect(chord('♭VII', 'C')).toBe('Bb');
	});

	it('understand a dominant of another chord', () => {
		expect(fromRoman('V7/vi', keyOf('C'))).toBe('E7');
		expect(fromRoman('V7/V', keyOf('Bb'))).toBe('C7');
		expect(fromRoman('vii°7/ii', keyOf('C'))).toBe('C#dim7');
	});

	it('refuse what is none', () => {
		for (const no of ['', 'VIII', 'IIII', 'H', 'V9', 'V/9', 'V/x', 'V/V/V', 'iv7b5'])
			expect(fromRoman(no, keyOf('C')), no).toBeNull();
	});

	it('come back as the same chord, every one in every key', () => {
		for (const k of KEYS)
			for (let pc = 0; pc < 12; pc++)
				for (const quality of QUALITIES)
					for (const bass of ['', '/E', '/Ab']) {
						const name = spellInKey(pc, keyOf('C')) + quality + bass;
						const back = respellChord(name, k);
						const [a, b] = [parseChord(name)!, parseChord(back)!];
						const where = `${name} in ${k.name}: ${back}`;
						expect(isChordName(back), where).toBe(true);
						expect(b.quality, where).toBe(quality);
						expect(chordClasses(b), where).toEqual(chordClasses(a));
						expect(bassClass(b), where).toBe(bassClass(a));
						expect(respellChord(back, k), where).toBe(back);
					}
	});
});

describe('transposing', () => {
	it('spells for the new key', () => {
		const [c, eb, e] = ['C', 'Eb', 'E'].map(keyOf);
		expect(['C', 'Am7', 'G/B', 'Bb', 'F#dim7'].map((n) => transposeChord(n, c, eb))).toEqual([
			'Eb',
			'Cm7',
			'Bb/D',
			'Db',
			'Adim7'
		]);
		expect(['C', 'Am7', 'G/B', 'Bb'].map((n) => transposeChord(n, c, e))).toEqual([
			'E',
			'C#m7',
			'B/D#',
			'D'
		]);
		expect(transposeChord('', c, e)).toBe('');
	});

	it('goes there and back', () => {
		for (const from of KEYS)
			for (const to of KEYS.filter((k) => k.mode === from.mode))
				for (const { chord } of diatonicChords(from, true)) {
					const there = transposeChord(chord, from, to);
					expect(transposeChord(there, to, from), `${chord} ${from.name} ${to.name}`).toBe(chord);
				}
	});
});
