// The splitter of a server with the Blood engine: the same network as BS-RoFormer SW, in a file for that engine
// (blood/ggmlengine). The page only names it; the server fetches it.

import type { PinnedFile } from '../pinned-file';
import type { StemKind } from '../model';
import type { SplitterId } from './catalog';

/** The splitters there are for that engine. */
export const NATIVE_SPLITTERS: Partial<Record<SplitterId, PinnedFile>> = {
	'bs-roformer-sw': {
		repo: 'studio409/BSRoformer-SW-6Stem-GGUF',
		revision: 'fcb2eb0f60cb1135a4cdffe6c40de43c53ee07a9',
		path: 'bs_roformer_sw_6stem-F16.gguf',
		size: 350443040,
		sha256: 'f4bb0d024db4cbb1d38c043652f7277d830e25babafcf013403ee7344641a82a'
	}
};

/** The stems it writes, each into a file of that name. */
export const NATIVE_STEMS: readonly StemKind[] = [
	'vocals',
	'drums',
	'bass',
	'guitar',
	'piano',
	'other'
];
