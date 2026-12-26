// What things in a song are called all over the studio, in the reader's language: "Chorus 2",
// "Verse 1 to Chorus 1", "Recording 3". Numbered only where there are several of a kind.

import { commonTexts } from '../../i18n/common';
import type { Run } from '../../make/jobs';
import type { Project, Section, Track } from '../../model';
import { stateTexts } from '../../state/texts';

const { t } = commonTexts;

type Kinds = readonly Pick<Section, 'kind'>[];
type Sections = readonly Pick<Section, 'id' | 'kind'>[];

/** Which of its kind each one is, from 1; null where there is only one, or `kindOf` gives null. */
export function numbered<T, K>(all: readonly T[], kindOf: (one: T) => K | null): (number | null)[] {
	const kinds = all.map(kindOf);
	return kinds.map((kind, i) =>
		kind === null || kinds.filter((k) => k === kind).length < 2
			? null
			: kinds.slice(0, i + 1).filter((k) => k === kind).length
	);
}

const withNumber = (name: string, n: number | null) => (n === null ? name : `${name} ${n}`);

/** Of all sections, in order. */
export function sectionNames(sections: Kinds): string[] {
	const numbers = numbered(sections, (s) => s.kind);
	return sections.map((s, i) => withNumber(t(`section.${s.kind}`), numbers[i]));
}

/** Of one; '' where there is none. */
export const sectionName = (sections: Kinds, index: number): string =>
	sectionNames(sections)[index] ?? '';

/** "Chorus 2", "Verse 1 to Chorus 1". */
export function runName(sections: Kinds, { first, last }: Run): string {
	const names = sectionNames(sections);
	return first === last ? names[first] : t('run', { first: names[first], last: names[last] });
}

/** The same for sections by their ids; '' when none of them is there. */
export function placeName(sections: Sections, ids: readonly string[]): string {
	const at = sections.flatMap((s, i) => (ids.includes(s.id) ? [i] : []));
	return at.length ? runName(sections, { first: at[0], last: at[at.length - 1] }) : '';
}

/** Of all tracks, by id: the person's own name, else its kind's. */
export function trackNames(
	tracks: readonly Pick<Track, 'id' | 'kind' | 'name'>[]
): Record<string, string> {
	const numbers = numbered(tracks, (x) => (x.name.trim() ? null : x.kind));
	return Object.fromEntries(
		tracks.map((x, i) => [x.id, x.name.trim() || withNumber(t(`stem.${x.kind}`), numbers[i])])
	);
}

export const songName = ({ name }: Pick<Project, 'name'>): string =>
	name.trim() || stateTexts.t('untitled');
