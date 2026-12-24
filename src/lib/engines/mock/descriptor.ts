import type { BackendDescriptor } from '../../yue2/backend';

export const descriptor: BackendDescriptor = {
	id: 'mock',
	label: 'Mock',
	description: 'A stand-in engine for testing the interface: no GPU, no download, sine tones.',
	models: {
		'ftw-4.6b': [{ id: 'mock', label: 'Mock', bytes: 0, default: true }],
		'yue2-3b': [{ id: 'mock', label: 'Mock', bytes: 0, default: true }]
	},
	decoders: [
		{ id: 'map-vae', label: 'Mock decoder', bytes: 0, default: true },
		{ id: 'rs-x3-v1', label: 'Mock decoder (RS)', bytes: 0 },
		{ id: 'rs-x3-v2', label: 'Mock decoder (RS v2)', bytes: 0 }
	],
	// it reads the tokenizer only
	files: () => [],
	create: async () => {
		const { createBackend } = await import('./engine');
		return createBackend();
	}
};
