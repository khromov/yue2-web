import type { BackendDescriptor } from '../../yue2/backend';

// Weight options are filled in once the ONNX exports exist (tools/onnx/).
export const descriptor: BackendDescriptor = {
	id: 'onnx-webgpu',
	label: 'ONNX Runtime Web',
	description:
		'onnxruntime-web on the WebGPU execution provider, running ONNX exports of the models.',
	models: {},
	decoders: [],
	create: async () => {
		const { createBackend } = await import('./engine');
		return createBackend();
	}
};
