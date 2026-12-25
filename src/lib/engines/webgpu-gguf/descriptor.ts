import type { BackendDescriptor } from '../../yue2/backend';
import { GGUF, GGUF_DECODERS, type HFFile } from '../../yue2/models';

// GPU memory below is what the engine allocates for the weights of one tower (the pipeline holds
// one tower at a time), measured on Apple M3 / Chrome; the KV cache comes on top: 112 KiB per
// row and stream for 28 layers, 152 KiB for 38 (F16).
export const descriptor: BackendDescriptor = {
	id: 'webgpu-gguf',
	label: 'WebGPU · GGUF',
	description:
		'Hand-written WebGPU kernels running the official GGUF quantizations, streamed straight from Hugging Face.',
	models: {
		'ftw-4.6b': [
			{
				id: 'Q6_K',
				label: 'Q6_K (v2)',
				bytes: GGUF['ftw-4.6b'].Q6_K.size,
				note: 'official quant, up to 2.2 GB of weights on the GPU per tower; validated against yue2.cpp',
				default: true
			},
			{
				id: 'Q8_0',
				label: 'Q8_0 (v2)',
				bytes: GGUF['ftw-4.6b'].Q8_0.size,
				note: 'recommended by the authors, up to 3.0 GB per tower; Q8_0 path validated on synthetic tensors only'
			}
		],
		'yue2-3b': [
			{
				id: 'Q6_K',
				label: 'Q6_K',
				bytes: GGUF['yue2-3b'].Q6_K.size,
				note: 'Serveurperso GGUF, up to 1.8 GB of weights on the GPU per tower; validated against yue2.cpp',
				default: true
			},
			{
				id: 'Q8_0',
				label: 'Q8_0',
				bytes: GGUF['yue2-3b'].Q8_0.size,
				note: 'Serveurperso GGUF, up to 2.4 GB per tower; Q8_0 path validated on synthetic tensors only'
			}
		]
	},
	decoders: [
		{
			id: 'map-vae',
			label: 'YuE2-Vae (m-a-p)',
			bytes: GGUF_DECODERS['map-vae'].size,
			note: 'float32, ~0.25 GB of weights + ~0.55 GB of tile buffers'
		},
		{
			id: 'rs-x3-v1',
			label: 'VAE RS x3 v1',
			bytes: GGUF_DECODERS['rs-x3-v1'].size,
			note: 'float32, ~0.77 GB of weights + ~0.62 GB of tile buffers'
		},
		{
			id: 'rs-x3-v2',
			label: 'VAE RS x3 v2',
			bytes: GGUF_DECODERS['rs-x3-v2'].size,
			note: 'Ruach Studio’s pick of the x3 decoders; float32, ~0.77 GB of weights + ~0.62 GB of tile buffers',
			default: true
		}
	],
	// one GGUF holds both towers; the decoder is its own
	files: (model, weights, decoder) =>
		[(GGUF[model] as Record<string, HFFile> | undefined)?.[weights], GGUF_DECODERS[decoder]].filter(
			(f): f is HFFile => !!f
		),
	create: async () => {
		const { createBackend } = await import('./engine');
		return createBackend();
	}
};
