// Making a section longer and shorter: what was cut off comes back when the bars do, and what is
// longer than it ever was goes round its chords from the start.

import { resizeSection } from '../../make/sections';
import { notesTo } from '../../make/songs';
import { beatsPerBar, sectionBeats, type Meter, type Project, type Section } from '../../model';
import { fitChords } from '../../theory/spans';

/** The chords and the tune a section had before its length was changed. */
export type Whole = Pick<Section, 'chords' | 'melody'>;

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * What a section's next length is cut from: what it was cut from before, as long as nobody has
 * written in it since; else what it has now.
 */
export function wholeOf(s: Section, meter: Meter, before: Whole | undefined): Whole {
	if (!before) return s;
	const beats = sectionBeats(s, meter);
	return {
		chords: same(fitChords(before.chords, beats), s.chords) ? before.chords : s.chords,
		melody: same(notesTo(before.melody, beats), s.melody) ? before.melody : s.melody
	};
}

/** What sections were cut from, by their ids, as long as the page is open. */
const wholes = new Map<string, Whole>();

/** wholeOf() for a section that is about to get another length. */
export function rememberWhole(s: Section, meter: Meter): Whole {
	const whole = wholeOf(s, meter, wholes.get(s.id));
	wholes.set(s.id, whole);
	return whole;
}

/** A section `bars` long, its chords and tune cut from `whole`. */
export function withBars(p: Project, id: string, bars: number, whole: Whole): Project {
	const sized = resizeSection(p, id, bars);
	if (sized === p) return p;
	return {
		...sized,
		sections: sized.sections.map((s) => {
			if (s.id !== id) return s;
			const beats = s.bars * beatsPerBar(p.meter);
			return {
				...s,
				chords: fitChords(whole.chords, beats),
				melody: notesTo(whole.melody, beats)
			};
		})
	};
}
