// onnxruntime-web, WebGPU build. The wasm binary is imported as a Vite asset so that it is
// bundled, hashed and served under the app's base path (GitHub Pages: /yue2-web), from a page
// or a worker alike. No COOP/COEP on GitHub Pages, so no SharedArrayBuffer: one wasm thread
// (the WebGPU EP does the work).

import * as ort from 'onnxruntime-web/webgpu';
import wasmUrl from 'onnxruntime-web/ort-wasm-simd-threaded.asyncify.wasm?url';

let configured = false;

export function getOrt(): typeof ort {
	if (!configured) {
		configured = true;
		ort.env.wasm.wasmPaths = { wasm: new URL(wasmUrl, self.location.href).href };
		ort.env.wasm.numThreads = 1;
		ort.env.wasm.proxy = false;
		ort.env.logLevel = 'warning';
	}
	return ort;
}

export type Ort = typeof ort;
export type OrtTensor = ort.Tensor;
export type OrtSession = ort.InferenceSession;
