// What of the models is on this computer: the cached files (yue2/storage.ts) matched with what
// the engines and the splitters can ask for.

import { ENGINES } from '../../../engines';
import type { BackendId, DecoderId, ModelFamily } from '../../../yue2/backend';
import type { HFFile } from '../../../yue2/models';
import type { CachedEntry } from '../../../yue2/storage';
import { SPLITTERS, type SplitterId } from '../../separation/catalog';

/** The files of a model without its decoder. An engine leaves out what it is not asked for. */
export const weightFiles = (engine: BackendId, model: ModelFamily, weights: string): HFFile[] =>
	ENGINES[engine].files(model, weights, '' as DecoderId);

export const decoderFiles = (engine: BackendId, decoder: DecoderId): HFFile[] =>
	ENGINES[engine].files('' as ModelFamily, '', decoder);

/** Either file does; which one is downloaded depends on the GPU. */
export const splitterFiles = (id: SplitterId): HFFile[][] => {
	const { file, fileF32 } = SPLITTERS[id];
	return fileF32 ? [[file], [fileF32]] : [[file]];
};

export interface Presence {
	/** there: all of it; partly: a download was stopped; none. */
	state: 'there' | 'partly' | 'none';
	/** Bytes here, of how many. */
	have: number;
	size: number;
	/** Cache names of what is here, to delete. */
	names: string[];
}

/** Which cache name a file has: made from its address by a hash, so looked up beforehand. */
export type NameOf = (file: HFFile) => string | undefined;

export function presence(
	files: readonly HFFile[],
	entries: readonly CachedEntry[],
	nameOf: NameOf
): Presence {
	const byName = new Map(entries.map((e) => [e.name, e]));
	const out: Presence = { state: 'none', have: 0, size: 0, names: [] };
	let whole = files.length > 0;
	for (const file of files) {
		out.size += file.size;
		const entry = byName.get(nameOf(file) ?? '');
		if (!entry || entry.partial || entry.size !== file.size) whole = false;
		if (!entry) continue;
		out.have += entry.size;
		out.names.push(entry.name);
	}
	if (whole) out.state = 'there';
	else if (out.names.length) out.state = 'partly';
	return out;
}

/** Of several sets of files that do the same, the one that is furthest. */
export function bestPresence(
	sets: readonly (readonly HFFile[])[],
	entries: readonly CachedEntry[],
	nameOf: NameOf
): Presence {
	const all = sets.map((files) => presence(files, entries, nameOf));
	const there = all.find((p) => p.state === 'there');
	const best = there ?? all.find((p) => p.state === 'partly') ?? all[0];
	// deleting it means all of it
	return { ...best, names: all.flatMap((p) => p.names) };
}

export interface ShelfFile {
	name: string;
	/** As it is called where it comes from. */
	title: string;
	size: number;
	partial: boolean;
	/** No version of a model this app reads: left by an earlier one. */
	old: boolean;
}

/** The files for a list, the largest first. `current`: the names this version reads. */
export function shelfFiles(
	entries: readonly CachedEntry[],
	current: ReadonlySet<string> | null
): ShelfFile[] {
	return entries
		.map(({ name, size, partial }) => ({
			name,
			title: name.replace(/^[0-9a-f]{16}-/, ''),
			size,
			partial,
			old: current !== null && !current.has(name)
		}))
		.sort((a, b) => b.size - a.size);
}
