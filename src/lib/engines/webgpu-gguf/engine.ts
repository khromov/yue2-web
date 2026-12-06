import type { YuE2Backend } from '../../yue2/backend';

// Implemented on the engine/webgpu-gguf branch.
export async function createBackend(): Promise<YuE2Backend> {
	throw new Error('The WebGPU · GGUF engine is not implemented yet.');
}
