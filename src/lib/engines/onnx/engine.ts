import type { YuE2Backend } from '../../yue2/backend';

// Implemented on the engine/onnx branch.
export async function createBackend(): Promise<YuE2Backend> {
	throw new Error('The ONNX Runtime Web engine is not implemented yet.');
}
