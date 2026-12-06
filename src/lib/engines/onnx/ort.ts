// onnxruntime-web with its WebGPU execution provider. Two builds of the same runtime exist:
// JSPI (JavaScript Promise Integration, Chrome 137+) and Asyncify (everywhere else); JSPI has much
// less overhead per operator, which matters for an LLM decode step of ~1000 small kernels. The
// wasm binaries are imported as Vite assets so they are bundled, hashed and served under the app's
// base path (GitHub Pages: /yue2-web), from a page or a worker alike. No COOP/COEP on GitHub Pages,
// so no SharedArrayBuffer: one wasm thread (the WebGPU EP does the work).

import type * as OrtNs from 'onnxruntime-web/webgpu';
import asyncifyWasm from 'onnxruntime-web/ort-wasm-simd-threaded.asyncify.wasm?url';
import jspiWasm from 'onnxruntime-web/ort-wasm-simd-threaded.jspi.wasm?url';

export type Ort = typeof OrtNs;
export type OrtTensor = OrtNs.Tensor;
export type OrtSession = OrtNs.InferenceSession;

let loading: Promise<Ort> | null = null;

/** Whether this browser runs the JSPI build (WebAssembly.Suspending / promising). */
export function hasJspi(): boolean {
	const wa = WebAssembly as unknown as Record<string, unknown>;
	return typeof wa.Suspending === 'function' && typeof wa.promising === 'function';
}

export function loadOrt(prefer: 'auto' | 'jspi' | 'asyncify' = 'auto'): Promise<Ort> {
	if (!loading) {
		loading = (async () => {
			const jspi = prefer === 'jspi' || (prefer === 'auto' && hasJspi());
			const ort = (
				jspi ? await import('onnxruntime-web/jspi') : await import('onnxruntime-web/webgpu')
			) as Ort;
			const wasm = jspi ? jspiWasm : asyncifyWasm;
			ort.env.wasm.wasmPaths = { wasm: new URL(wasm, self.location.href).href };
			ort.env.wasm.numThreads = 1;
			ort.env.wasm.proxy = false;
			ort.env.logLevel = 'warning';
			return ort;
		})();
		// a failed import (network, offline) must not stick: the next call tries again
		loading.catch(() => {
			loading = null;
		});
	}
	return loading;
}
