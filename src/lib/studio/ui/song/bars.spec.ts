import { expect, it } from 'vitest';
import { hashSection, type Project } from '../../model';
import { starterProject } from '../../state/starter';
import { wholeOf, withBars, type Whole } from './bars';

const chords = ['Am', 'Dm', 'C', 'G', 'Am', 'F', 'C', 'G'];
const start = starterProject();
const { id } = start.sections[1];
const p: Project = {
	...start,
	sections: start.sections.map((s) =>
		s.id === id
			? {
					...s,
					bars: 8,
					chords: chords.map((chord) => ({ chord, beats: 4 })),
					melody: [
						{ start: 0, length: 2, pitch: 60, velocity: 1 },
						{ start: 26, length: 4, pitch: 64, velocity: 1 }
					]
				}
			: s
	)
};
const sectionOf = (q: Project) => q.sections.find((s) => s.id === id)!;
const named = (q: Project) => sectionOf(q).chords.map((c) => c.chord);

/** One press after the other, as the card does it. */
function press(q: Project, bars: readonly number[], whole?: Whole) {
	for (const n of bars) {
		whole = wholeOf(sectionOf(q), q.meter, whole);
		q = withBars(q, id, n, whole);
	}
	return { q, whole };
}

it('gives back what was cut off a section, its tune too', () => {
	const { q } = press(p, [7, 6]);
	expect(named(q)).toEqual(chords.slice(0, 6));
	expect(sectionOf(q).melody).toHaveLength(1);
	const back = press(p, [7, 6, 7, 8]).q;
	expect(named(back)).toEqual(chords);
	// what was made for it suits it again
	expect(hashSection(back, sectionOf(back))).toBe(hashSection(p, sectionOf(p)));
});

it('goes round the chords from the start where a section grows, also bar by bar', () => {
	expect(named(press(p, [9, 10, 11]).q)).toEqual([...chords, 'Am', 'Dm', 'C']);
	expect(named(press(p, [6, 10]).q)).toEqual([...chords, 'Am', 'Dm']);
});

it('forgets what was cut off once something else is written', () => {
	const { q, whole } = press(p, [4]);
	const other = {
		...q,
		sections: q.sections.map((s) =>
			s.id === id ? { ...s, chords: [{ chord: 'E', beats: 16 }] } : s
		)
	};
	const longer = press(other, [8], whole).q;
	expect(new Set(named(longer))).toEqual(new Set(['E']));
	// the tune wasn't touched
	expect(sectionOf(longer).melody).toEqual(sectionOf(p).melody);
});
