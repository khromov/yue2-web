// The voices of catalog.ts at work, each loaded only when a line needs it. In the voice's worker.

import runtime from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url';
import type { PitchFinder } from '../analysis/pitch';
import { readPinnedFile } from '../pinned-file';
import { VOICES, type VoiceId } from './catalog';
import type { Speaker } from './types';

/** The files of a voice, by their names in the catalog. */
export type VoiceBytes = Readonly<Record<string, Uint8Array<ArrayBuffer>>>;
export type Ort = typeof import('onnxruntime-web/wasm');

/** For a voice that doesn't tell how high it speaks: finds it in its sound. */
export type LoadFinder = () => Promise<PitchFinder>;

const LOADERS: Record<
	VoiceId,
	(ort: Ort, files: VoiceBytes, finder: LoadFinder) => Promise<Speaker>
> = {
	'tiny-voca': async (ort, files) => (await import('./tiny-voca')).tinyVoca(ort, files),
	liltts: async (ort, files, finder) => (await import('./liltts')).liltts(ort, files, finder)
};

/** `finder`: where the pitch finder's network is (static/studio/swift-f0/). */
export async function loadSpeaker(id: VoiceId, finder: string): Promise<Speaker> {
	const [ort, ...files] = await Promise.all([
		loadOrt(),
		...Object.entries(VOICES[id].files).map(
			async ([name, file]) => [name, await readPinnedFile(file)] as const
		)
	]);
	return LOADERS[id](ort, Object.fromEntries(files), async () =>
		(await import('../analysis/swift-f0')).loadSwiftF0(finder)
	);
}

/**
 * onnxruntime-web's plain WebAssembly build, as the note finder has it (analysis/swift-f0.ts): these
 * networks are small, and the GPU is the music's.
 */
async function loadOrt(): Promise<Ort> {
	const ort = await import('onnxruntime-web/wasm');
	ort.env.wasm.wasmPaths = { wasm: new URL(runtime, self.location.href).href };
	// one thread is all there is on GitHub Pages, and all that may be taken from what plays
	ort.env.wasm.numThreads = 1;
	ort.env.wasm.proxy = false;
	ort.env.logLevel = 'error';
	return ort;
}
