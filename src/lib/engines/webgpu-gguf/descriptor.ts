import type { BackendDescriptor } from '../../yue2/backend';
import { GGUF, GGUF_DECODERS } from '../../yue2/models';

export const descriptor: BackendDescriptor = {
	id: 'webgpu-gguf',
	label: 'WebGPU · GGUF',
	description:
		'Hand-written WebGPU kernels running the official GGUF quantizations, streamed straight from Hugging Face.',
	models: {
		'ftw-4.6b': [
			{
				id: 'Q6_K',
				label: 'Q6_K',
				bytes: GGUF['ftw-4.6b'].Q6_K.size,
				note: 'official quant, 8–12 GB GPUs',
				default: true
			},
			{
				id: 'Q8_0',
				label: 'Q8_0',
				bytes: GGUF['ftw-4.6b'].Q8_0.size,
				note: 'official quant, recommended by the authors, 12 GB+'
			}
		],
		'yue2-3b': [
			{
				id: 'Q6_K',
				label: 'Q6_K',
				bytes: GGUF['yue2-3b'].Q6_K.size,
				note: 'Serveurperso GGUF',
				default: true
			},
			{ id: 'Q8_0', label: 'Q8_0', bytes: GGUF['yue2-3b'].Q8_0.size, note: 'Serveurperso GGUF' }
		]
	},
	decoders: [
		{
			id: 'map-vae',
			label: 'YuE2-Vae (m-a-p)',
			bytes: GGUF_DECODERS['map-vae'].size,
			default: true
		},
		{
			id: 'rs-x3-v1',
			label: 'VAE RS x3 v1',
			bytes: GGUF_DECODERS['rs-x3-v1'].size,
			note: 'Ruach Studio default'
		}
	],
	create: async () => {
		const { createBackend } = await import('./engine');
		return createBackend();
	}
};
