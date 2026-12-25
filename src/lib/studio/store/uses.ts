// Which files of the store a project needs.

import type { Project } from '../model';
import { fittedId } from './assets';

/** Ids of the sounds its takes and songs play. */
export function usedSounds(p: Pick<Project, 'tracks' | 'songs'>): Set<string> {
	const ids = new Set(p.songs.map((s) => s.assetId));
	for (const track of p.tracks)
		for (const clip of track.clips)
			for (const take of clip.takes) if (take.assetId !== null) ids.add(take.assetId);
	return ids;
}

/** The project without the assets that nothing in it plays any more; itself when there are none. */
export function withoutUnusedAssets(p: Project): Project {
	const used = usedSounds(p);
	const assets = p.assets.filter((a) => used.has(a.id));
	return assets.length === p.assets.length ? p : { ...p, assets };
}

export interface Mentions {
	ids: Set<string>;
	/** Of the stretched versions of sounds at the rates they are played at. */
	fitted: Set<string>;
}

/**
 * Every text in a stored project that could be an id, whatever version wrote it and however
 * damaged it is: what may be deleted is decided by this, so it errs on the side of keeping. Its
 * `assets` list alone is no use of a sound.
 */
export function addMentions(project: unknown, into: Mentions): void {
	const stack: unknown[] = [];
	if (typeof project === 'object' && project !== null)
		for (const [key, value] of Object.entries(project)) if (key !== 'assets') stack.push(value);
	while (stack.length) {
		const v = stack.pop();
		if (typeof v === 'string') {
			// Ids are short; lyrics aren't
			if (v.length <= 64) into.ids.add(v);
		} else if (typeof v === 'object' && v !== null && !ArrayBuffer.isView(v)) {
			const { assetId, fit } = v as { assetId?: unknown; fit?: { rate?: unknown } | null };
			if (typeof assetId === 'string' && typeof fit?.rate === 'number')
				into.fitted.add(fittedId(assetId, fit.rate));
			// Music tokens are the bulk of a project, and no ids
			for (const item of Object.values(v)) if (typeof item !== 'number') stack.push(item);
		}
	}
}
