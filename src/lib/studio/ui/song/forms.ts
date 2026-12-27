// Song forms to begin from: sections in a common order, with chords from the library that suit
// each, so that a new song can be heard before a word of it is written.

import {
	beatsPerBar,
	type ChordSpan,
	type Meter,
	type Project,
	type Section,
	type SectionKind
} from '../../model';
import { newSection } from '../../make/sections';
import { keyOf, type Key } from '../../theory/keys';
import { applyProgression, findProgressions, type Progression } from '../../theory/progressions';
import { fitChords } from '../../theory/spans';
import { hasChords, sameChords } from './row';

export const FORM_IDS = ['sketch', 'verse-chorus', 'pop', 'aaba', 'verses', 'blues'] as const;
export type FormId = (typeof FORM_IDS)[number];

type Part = readonly [kind: SectionKind, bars: number];

export const FORMS: Record<FormId, readonly Part[]> = {
	sketch: [
		['verse', 8],
		['chorus', 8]
	],
	'verse-chorus': [
		['intro', 4],
		['verse', 8],
		['chorus', 8],
		['verse', 8],
		['chorus', 8],
		['outro', 4]
	],
	pop: [
		['intro', 4],
		['verse', 8],
		['pre-chorus', 4],
		['chorus', 8],
		['verse', 8],
		['pre-chorus', 4],
		['chorus', 8],
		['bridge', 8],
		['chorus', 8],
		['outro', 4]
	],
	// thirty-two bars: the same eight three times, with others before the last
	aaba: [
		['verse', 8],
		['verse', 8],
		['bridge', 8],
		['verse', 8]
	],
	verses: [
		['intro', 4],
		['verse', 8],
		['verse', 8],
		['interlude', 4],
		['verse', 8],
		['outro', 4]
	],
	blues: [
		['verse', 12],
		['verse', 12],
		['lead', 12],
		['verse', 12]
	]
};

/** Sections that play what another one does: an intro hints at the verse, a solo goes over it. */
const LIKE: Partial<Record<SectionKind, SectionKind>> = {
	intro: 'verse',
	interlude: 'verse',
	lead: 'verse',
	outro: 'chorus'
};

const BLUES = { major: 'blues-12', minor: 'minor-blues' } as const;

/** The progressions a part can have: those that come out even in its bars, the usual ones first. */
function choices(kind: SectionKind, bars: number, key: Key): Progression[] {
	return findProgressions({ mode: key.mode, kind }).filter(
		(p) => bars % p.bars.length === 0 && p.bars.length > 1
	);
}

/**
 * A form's sections, with chords in a key. Sections of one kind have the same ones, a chorus others
 * than its verse. Another seed takes other progressions; 0 the most usual.
 */
export function formSections(form: FormId, key: Key, meter: Meter, seed = 0): Section[] {
	const parts = FORMS[form];
	const chosen = new Map<SectionKind, ChordSpan[]>();
	const used = new Set<string>();
	const chordsOf = (kind: SectionKind, bars: number): ChordSpan[] => {
		const known = chosen.get(kind);
		if (known) return known;
		const model = parts.find(([k]) => k === LIKE[kind]);
		if (model) return chordsOf(...model);
		const own = form === 'blues' ? BLUES[key.mode] : null;
		const all = choices(kind, bars, key).filter((p) => (own ? p.id === own : !used.has(p.id)));
		const pick = all[seed % all.length];
		used.add(pick.id);
		const chords = applyProgression(pick, key, bars, meter);
		chosen.set(kind, chords);
		return chords;
	};
	return parts.map(([kind, bars]) =>
		newSection(kind, bars, meter, {
			chords: fitChords(chordsOf(kind, bars), bars * beatsPerBar(meter))
		})
	);
}

/** What a section of a kind has when it is added: usual lengths of songs of today. */
const USUAL_BARS: Partial<Record<SectionKind, number>> = {
	intro: 4,
	'pre-chorus': 4,
	'post-chorus': 4,
	interlude: 4,
	outro: 4
};

/**
 * A new section for a song: with the chords and the length of the last one of its kind, or with some
 * that suit it, so that it can be heard at once. Without words. In a song that has no chords yet it has
 * none either.
 */
export function sectionFor(
	p: Pick<Project, 'sections' | 'meter' | 'key'>,
	kind: SectionKind
): Section {
	const beats = beatsPerBar(p.meter);
	const same = p.sections.findLast((s) => s.kind === kind);
	const bars = same?.bars ?? USUAL_BARS[kind] ?? 8;
	const model = same ?? p.sections.find((s) => s.kind === LIKE[kind]);
	if (model && hasChords(model.chords))
		return newSection(kind, bars, p.meter, { chords: fitChords(model.chords, bars * beats) });
	if (!p.sections.some((s) => hasChords(s.chords))) return newSection(kind, bars, p.meter);
	const key = keyOf(p.key);
	const fresh = choices(kind, bars, key)
		.map((x) => applyProgression(x, key, bars, p.meter))
		.find((chords) => !p.sections.some((s) => sameChords(chords, s.chords)));
	return newSection(kind, bars, p.meter, fresh && { chords: fresh });
}

/** Nothing of a song is there yet: no chord, no word, no note, no sound. */
export function isBlank(p: Pick<Project, 'sections' | 'tracks' | 'songs'>): boolean {
	return (
		!p.songs.length &&
		p.tracks.every((t) => !t.clips.length) &&
		p.sections.every((s) => !hasChords(s.chords) && !s.lyrics.trim() && !s.melody.length)
	);
}

/** The song with a form's sections instead of its own, and what lay on those gone with them. */
export function withForm(p: Project, sections: Section[], key: string): Project {
	const old = new Set(p.sections.map((s) => s.id));
	return {
		...p,
		key,
		sections,
		tracks: p.tracks.map((t) =>
			t.clips.some((c) => c.sectionId !== null && old.has(c.sectionId))
				? { ...t, clips: t.clips.filter((c) => c.sectionId === null || !old.has(c.sectionId)) }
				: t
		)
	};
}
