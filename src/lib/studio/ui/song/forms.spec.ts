import { describe, expect, it } from 'vitest';
import { beatsPerBar, type Meter } from '../../model';
import { emptyProject, starterProject } from '../../state/starter';
import { checkSections } from '../../theory/check';
import { keyOf } from '../../theory/keys';
import { cutChords, totalBeats } from '../../theory/spans';
import { FORM_IDS, FORMS, formSections, isBlank, sectionFor, withForm } from './forms';
import { hasChords, sameChords } from './row';

const METERS: Meter[] = [
	{ beats: 4, unit: 4 },
	{ beats: 3, unit: 4 },
	{ beats: 6, unit: 8 }
];

describe('formSections', () => {
	it.each(FORM_IDS)('%s is full of chords in every key, meter and seed', (id) => {
		for (const key of ['C', 'F#m', 'Bb', 'Am'])
			for (const meter of METERS)
				for (let seed = 0; seed < 9; seed++) {
					const sections = formSections(id, keyOf(key), meter, seed);
					expect(sections.map((s) => [s.kind, s.bars])).toEqual(FORMS[id]);
					for (const s of sections) {
						expect(totalBeats(s.chords)).toBeCloseTo(s.bars * beatsPerBar(meter));
						expect(s.chords.every((c) => c.chord)).toBe(true);
					}
					expect(checkSections({ sections, meter, tempo: 100, key })).toEqual([]);
				}
	});

	it('gives one kind the same chords and a chorus its own', () => {
		for (let seed = 0; seed < 12; seed++) {
			const s = formSections('pop', keyOf('G'), METERS[0], seed);
			const chords = (i: number) => JSON.stringify(s[i].chords);
			expect(chords(1)).toBe(chords(4));
			expect(chords(3)).toBe(chords(8));
			expect(chords(1)).not.toBe(chords(3));
			// the intro is the verse's first half
			expect(s[0].chords).toEqual(cutChords(s[1].chords, 0, 16));
		}
	});

	it('plays the blues, and other chords for another seed', () => {
		const [verse] = formSections('blues', keyOf('E'), METERS[0], 3);
		expect(verse.chords.map((c) => c.chord).slice(0, 5)).toEqual(['E7', 'E7', 'E7', 'E7', 'A7']);
		const first = (seed: number) =>
			formSections('sketch', keyOf('C'), METERS[0], seed)[0].chords.map((c) => c.chord);
		expect(first(0)).not.toEqual(first(1));
	});
});

describe('isBlank', () => {
	it('is so until something was written', () => {
		const p = emptyProject();
		expect(isBlank(p)).toBe(true);
		expect(isBlank({ ...p, sections: [] })).toBe(true);
		expect(isBlank(starterProject())).toBe(false);
		expect(isBlank({ ...p, sections: [{ ...p.sections[0], lyrics: 'Hello' }] })).toBe(false);
	});
});

it('takes the place of the sections there are, with what lies on them', () => {
	const p = emptyProject();
	const clip = {
		id: 'c',
		sectionId: p.sections[0].id,
		start: 0,
		length: 4,
		takes: [],
		active: null,
		gain: 0,
		fadeIn: 0,
		fadeOut: 0
	};
	const track = {
		id: 't',
		name: '',
		kind: 'bass' as const,
		style: '',
		clips: [clip, { ...clip, id: 'free', sectionId: null }],
		level: 0,
		pan: 0,
		mute: false,
		solo: false
	};
	const sections = formSections('sketch', keyOf('Am'), p.meter);
	const next = withForm({ ...p, tracks: [track] }, sections, 'Am');
	expect(next.sections).toBe(sections);
	expect(next.key).toBe('Am');
	expect(next.tracks[0].clips.map((c) => c.id)).toEqual(['free']);
});

describe('sectionFor', () => {
	const p = starterProject();

	it('has the chords and the length of the last of its kind, and no words', () => {
		const verse = sectionFor(p, 'verse');
		expect(verse.chords).toEqual(p.sections[3].chords);
		expect([verse.bars, verse.lyrics, verse.id === p.sections[3].id]).toEqual([8, '', false]);
	});

	it('has some of its own where the song has none of the kind', () => {
		const bridge = sectionFor(p, 'bridge');
		expect(bridge.chords.every((c) => c.chord)).toBe(true);
		expect(p.sections.some((s) => sameChords(s.chords, bridge.chords))).toBe(false);
		// a solo goes over the verse
		expect(sameChords(sectionFor(p, 'lead').chords, p.sections[1].chords)).toBe(true);
	});

	it('is empty in a song without chords', () => {
		expect(hasChords(sectionFor(emptyProject(), 'chorus').chords)).toBe(false);
	});
});
