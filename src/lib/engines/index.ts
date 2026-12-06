import type { BackendDescriptor, BackendId } from '../yue2/backend';
import { descriptor as webgpuGguf } from './webgpu-gguf/descriptor';
import { descriptor as onnxWebgpu } from './onnx/descriptor';

export const ENGINES: Record<BackendId, BackendDescriptor> = {
	'webgpu-gguf': webgpuGguf,
	'onnx-webgpu': onnxWebgpu
};

export const DEFAULT_ENGINE: BackendId = 'webgpu-gguf';
