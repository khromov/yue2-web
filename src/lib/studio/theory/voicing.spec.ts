import { describe, expect, it } from 'vitest';
import { bassClass, chordClasses, chordPitches, parseChord, QUALITIES } from './chords';
import { progressionChords, PROGRESSIONS } from './progressions';
import { keyOf } from './keys';
import { chordNotes, movement, PREVIEW_RANGE, voiceChords } from './voicing';

describe('voicing chords', () => {
	it('has every tone once, in range, above the right bass', () => {
		for (const root of ['C', 'F#', 'Bb', 'E'])
			for (const quality of QUALITIES)
				for (const bass of ['', '/D']) {
					const name = root + quality + bass;
					const chord = parseChord(name)!;
					const [v] = voiceChords([name]);
					expect(v!.notes.map((n) => n % 12).sort(), name).toEqual(chordClasses(chord).sort());
					expect(Math.min(...v!.notes), name).toBeGreaterThanOrEqual(PREVIEW_RANGE.low);
					expect(Math.max(...v!.notes), name).toBeLessThanOrEqual(PREVIEW_RANGE.high);
					expect(v!.bass % 12, name).toBe(bassClass(chord));
					expect(v!.bass, name).toBeLessThan(v!.notes[0]);
				}
	});

	it('moves as a hand would: common tones stay', () => {
		const [c, am, f] = voiceChords(['C', 'Am', 'F']).map((v) => v!.notes);
		expect(movement(c, am)).toBeLessThanOrEqual(3);
		expect(am.filter((n) => c.includes(n))).toHaveLength(2);
		expect(f.filter((n) => am.includes(n))).toHaveLength(2);
	});

	it('moves far less than chords in root position, over the whole library', () => {
		const travel = (all: number[][]) =>
			all.slice(1).reduce((sum, notes, i) => sum + movement(all[i], notes), 0);
		let led = 0;
		let blocks = 0;
		for (const p of PROGRESSIONS) {
			const names = progressionChords(p, keyOf(p.mode === 'major' ? 'D' : 'Bm')).flat();
			const voiced = travel(voiceChords(names).map((v) => v!.notes));
			const plain = travel(names.map((n) => chordPitches(parseChord(n)!, 60)));
			expect(voiced, p.id).toBeLessThanOrEqual(plain + 1);
			led += voiced;
			blocks += plain;
		}
		expect(led).toBeLessThan(blocks * 0.6);
	});

	it('goes over a gap as if it were not there', () => {
		const voiced = voiceChords(['C', '', 'what', 'Am']);
		expect(voiced[1]).toBeNull();
		expect(voiced[2]).toBeNull();
		expect(voiced[3]).toEqual(voiceChords(['C', 'Am'])[1]);
		expect(voiceChords([])).toEqual([]);
	});

	it('gives held notes for listening', () => {
		const notes = chordNotes([
			{ chord: 'C', beats: 4 },
			{ chord: '', beats: 2 },
			{ chord: 'G7/B', beats: 2 }
		]);
		const at = (start: number) => notes.filter((n) => n.start === start);
		expect(at(0)).toHaveLength(4);
		expect(at(0).every((n) => n.length === 4)).toBe(true);
		expect(at(4)).toHaveLength(0);
		expect(at(6)).toHaveLength(5);
		expect(Math.min(...at(6).map((n) => n.pitch)) % 12).toBe(11);
	});
});
