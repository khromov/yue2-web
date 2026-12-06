import type { BackendDescriptor, BackendId } from '../yue2/backend';
import { descriptor as webgpuGguf } from './webgpu-gguf/descriptor';
import { descriptor as onnxWebgpu } from './onnx/descriptor';
import { descriptor as mock } from './mock/descriptor';

export const ENGINES: Record<BackendId, BackendDescriptor> = {
	'webgpu-gguf': webgpuGguf,
	'onnx-webgpu': onnxWebgpu,
	mock
};

/** Engines offered in the picker; the mock engine only with ?mock in the URL. */
export function visibleEngines(showMock: boolean): BackendDescriptor[] {
	return Object.values(ENGINES).filter((e) => e.id !== 'mock' || showMock);
}

export const DEFAULT_ENGINE: BackendId = 'webgpu-gguf';
