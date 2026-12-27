// Style tags that shall be heard more than the others (Project.strongTags): which of them hold for
// a style line, and what they are to the engine. Measured and decided: docs/STUDIO.md.

import type { Emphasis } from '../../yue2/edit-types';
import { styleTags, type Project, type TagStrength } from '../model';

/** At once. Each is one more reading of the whole song for the engine, in time and in memory. */
export const MOST_STRONG = 3;

/** How much more a tag is asked for: not at all, or by a weight. */
export type TagWeight = 0 | TagStrength['weight'];

/** What the studio asks with. Weight 1 brought nothing in some songs (docs/STUDIO.md), so it isn't offered. */
export const MORE = 2 satisfies TagWeight;

export const tagKey = (tag: string): string => tag.trim().toLowerCase();

/** Those of `strong` whose tag is in the style line, each once, the first ones where there are too many. */
export function strongIn(style: string, strong: readonly TagStrength[] = []): TagStrength[] {
	const inLine = new Set(styleTags(style).map(tagKey));
	const out: TagStrength[] = [];
	for (const s of strong) {
		const tag = tagKey(s.tag);
		if (inLine.delete(tag) && out.length < MOST_STRONG) out.push({ tag, weight: s.weight });
	}
	return out;
}

/** A style line's tags with how much more each is asked for, one said twice once. */
export function tagWeights(
	p: Pick<Project, 'style' | 'strongTags'>
): { tag: string; weight: TagWeight }[] {
	const weights = new Map(p.strongTags?.map((s) => [s.tag, s.weight]));
	const seen = new Set<string>();
	return styleTags(p.style).flatMap((tag) => {
		const key = tagKey(tag);
		if (seen.has(key)) return [];
		seen.add(key);
		return [{ tag, weight: weights.get(key) ?? 0 }];
	});
}

/** The project's style line with its strong tags; without any there is no field for them. */
export function withStyle<P extends Pick<Project, 'style' | 'strongTags'>>(
	p: P,
	style: string,
	strong: readonly TagStrength[]
): P {
	const strongTags = strongIn(style, strong);
	const next = { ...p, style, strongTags };
	if (!strongTags.length) delete (next as Partial<typeof next>).strongTags;
	return next;
}

/** For MusicJob.emphasis; undefined: none. */
export function emphasisFor(p: Pick<Project, 'style' | 'strongTags'>): Emphasis[] | undefined {
	const strong = strongIn(p.style, p.strongTags);
	return strong.length
		? strong.map(({ tag, weight }) => ({ kind: 'tag', text: tag, weight }))
		: undefined;
}
