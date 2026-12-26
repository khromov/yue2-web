// Loads the pitch network and the runtime for it, in a browser. onnxruntime-web's plain
// WebAssembly build is enough: the network is tiny, and the GPU stays free for the music.

import runtime from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url';
import { swiftF0, type PitchFinder } from './pitch';

let loading: Promise<PitchFinder> | null = null;

/** `url`: where the network is (static/studio/swift-f0/). */
export function loadSwiftF0(url: string): Promise<PitchFinder> {
	loading ??= load(url);
	// a failed download must not stick: the next call tries again
	loading.catch(() => (loading = null));
	return loading;
}

async function load(url: string): Promise<PitchFinder> {
	const [ort, model] = await Promise.all([import('onnxruntime-web/wasm'), download(url)]);
	ort.env.wasm.wasmPaths = { wasm: new URL(runtime, self.location.href).href };
	// No cross-origin isolation on GitHub Pages, so no threads
	ort.env.wasm.numThreads = 1;
	ort.env.wasm.proxy = false;
	ort.env.logLevel = 'warning';
	return swiftF0(ort, await ort.InferenceSession.create(model));
}

async function download(url: string): Promise<Uint8Array> {
	const res = await fetch(url);
	if (!res.ok) throw new Error(`The note finder could not be loaded (${res.status}).`);
	return new Uint8Array(await res.arrayBuffer());
}
