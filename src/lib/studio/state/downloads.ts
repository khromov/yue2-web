// What the next job has to download before it can begin, and how much that is. Several GB the first
// time: nobody should find out by waiting.

import { runFiles } from '../../ui/first-run';
import { hfUrl, isOverridden, type HFFile } from '../../yue2/models';
import type { Selection } from '../../yue2/pipeline';
import { bytesHere } from '../../yue2/storage';
import type { PlaceId } from '../engine/types';
import { SPLITTERS, splitterFile, type SplitterId } from '../separation/catalog';

export interface Downloads {
	/** Bytes still to come: of the model that makes the music, and of the one that splits it. */
	music: number;
	splitter: number;
	total: number;
}

/** How much of a file is here already, one that was stopped halfway too. */
type Here = (url: string, size: number) => Promise<number>;

/**
 * null: the browser can't tell what it has. On a server the music's model is the server's; the
 * splitter always runs here, from the file this GPU takes.
 */
export async function missingFiles(
	place: PlaceId,
	selection: Selection,
	splitter: SplitterId | null,
	halfFloats = true,
	here: Here = bytesHere
): Promise<Downloads | null> {
	const missing = async (f: HFFile) => {
		const url = hfUrl(f);
		// a mirror's files are read from it every time and never kept
		return isOverridden(url) ? 0 : f.size - (await here(url, f.size));
	};
	const bytesOf = async (files: HFFile[]) => {
		let bytes = 0;
		for (const f of files) bytes += await missing(f);
		return bytes;
	};
	try {
		const music = place === 'server' ? 0 : await bytesOf(runFiles(selection));
		let split = 0;
		if (splitter) {
			split = await bytesOf([splitterFile(SPLITTERS[splitter], halfFloats)]);
		}
		return { music, splitter: split, total: music + split };
	} catch {
		return null;
	}
}
