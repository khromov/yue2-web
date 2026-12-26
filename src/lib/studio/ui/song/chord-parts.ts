// A chord put together from its parts in the picker: a root, one of the qualities, another bass.

import {
	bassClass,
	chordClasses,
	chordName,
	parseChord,
	spellBass,
	type Chord,
	type Quality
} from '../../theory/chords';
import { spellInKey, type Key } from '../../theory/keys';
import { noteClass } from '../../theory/notes';

/** What the picker shows for a place without a chord: the key's own. */
export function startingChord(name: string, key: Key): Chord {
	return (
		parseChord(name) ?? { root: key.tonic, quality: key.mode === 'minor' ? 'm' : '', bass: null }
	);
}

/** The chord on another root, a bass that is not the root moved along. */
export function withRoot(c: Chord, pitchClass: number, key: Key): string {
	const root = spellInKey(pitchClass, key);
	const by = pitchClass - noteClass(c.root)!;
	const bass =
		c.bass === null
			? null
			: spellBass(root, c.quality, spellInKey((noteClass(c.bass)! + by + 24) % 12, key));
	return chordName({ ...c, root, bass });
}

export const withQuality = (c: Chord, quality: Quality): string =>
	chordName({
		...c,
		quality,
		bass: c.bass === null ? null : spellBass(c.root, quality, c.bass)
	});

/** null: the root itself. */
export const withBass = (c: Chord, pitchClass: number | null, key: Key): string =>
	chordName({
		...c,
		bass:
			pitchClass === null || pitchClass === noteClass(c.root)
				? null
				: spellBass(c.root, c.quality, spellInKey(pitchClass, key))
	});

/** Its tones on the keys of one octave, and which of them the bass has. */
export function tonesOf(c: Chord): { tones: ReadonlySet<number>; bass: number } {
	return { tones: new Set([...chordClasses(c), bassClass(c)]), bass: bassClass(c) };
}
