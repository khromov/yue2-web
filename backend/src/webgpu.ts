// WebGPU for the app's engine outside a browser: Dawn (the `webgpu` package) as navigator.gpu,
// and its globals (GPUBufferUsage, GPUMapMode, …). Dawn works on a process's main thread only:
// a Bun Worker that maps a buffer crashes.

import { create, globals } from 'webgpu';

export function installWebGpu(flags: string[]): GPU {
	Object.assign(globalThis, globals);
	const gpu = create(flags);
	Object.defineProperty(globalThis.navigator, 'gpu', { value: gpu, configurable: true });
	return gpu;
}

/** A readable name of an adapter, as the page's GPU check writes it. */
export function adapterName(adapter: GPUAdapter): string {
	const i = adapter.info;
	return [i.vendor, i.architecture, i.description].filter(Boolean).join(' · ') || 'unknown GPU';
}

/** Dawn fell back to a driver that runs on the CPU (no GPU visible to the process). */
export function isSoftware(adapter: GPUAdapter): boolean {
	const i = adapter.info;
	return /llvmpipe|lavapipe|swiftshader|software/i.test(
		`${i.vendor} ${i.architecture} ${i.description}`
	);
}
