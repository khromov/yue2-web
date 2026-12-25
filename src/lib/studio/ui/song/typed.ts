// Chords typed by hand: one, or a whole row of them for the places after it.

import { chordName, nearestChord } from '../../theory/chords';

export interface Typed {
	/** As the model reads them; '' where the text says that there is none. */
	chords: string[];
	/** What could not be read as a chord; null: all of it could. */
	unknown: string | null;
}

/** "–", "-", "n.c." and the like: a place left empty. */
const NONE = /^(?:[-–—_.%]|n\.?c\.?|0)$/i;

/**
 * "Am", "Am F C G", "Am | F | C G": every chord goes to a place of its own. Chords the model doesn't
 * know become the nearest it does (C9: C7).
 */
export function readTyped(text: string): Typed {
	const words = text
		.trim()
		.split(/[\s|,;]+/)
		.filter(Boolean);
	const chords: string[] = [];
	for (const word of words) {
		if (NONE.test(word)) chords.push('');
		else {
			const near = nearestChord(word);
			if (!near) return { chords: [], unknown: word };
			chords.push(chordName(near.chord));
		}
	}
	// nothing typed: no chord
	return { chords: chords.length ? chords : [''], unknown: null };
}

/** Whether a key begins a chord: the notes' letters, H among them for whoever learnt them so. */
export const beginsChord = (key: string): boolean => /^[a-h]$/i.test(key);
