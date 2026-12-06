import type {
	BackendDescriptor,
	DecoderOption,
	ModelFamily,
	WeightOption
} from '../../yue2/backend';
import { DECODER_GRAPHS, LM_VARIANTS } from './catalog';

/**
 * Where the ONNX exports (tools/onnx/) are hosted. PLACEHOLDERS until they are uploaded to the
 * user's Hugging Face account: replace the owner (and pin the revisions to the upload commits).
 * A local mirror laid out as `<repo>/<path>` works with `?models=http://localhost:8091`.
 */
export const ONNX_HF_OWNER = 'onnx-placeholder';
export const ONNX_REPOS = {
	'yue2-3b': { repo: `${ONNX_HF_OWNER}/YuE2-3B-ONNX-WebGPU`, revision: 'main' },
	'ftw-4.6b': { repo: `${ONNX_HF_OWNER}/YuE2-RS-FTW-4.6B-ONNX-WebGPU`, revision: 'main' },
	decoders: { repo: `${ONNX_HF_OWNER}/YuE2-Decoders-ONNX-WebGPU`, revision: 'main' }
} as const;

const VARIANT_NOTES: Record<string, { label: string; note: string; default?: boolean }> = {
	q8: {
		label: 'int8',
		note: '8-bit weights (MatMulNBits, blocks of 32), float32 activations; recommended',
		default: true
	},
	q4: {
		label: 'int4',
		note: '4-bit weights: smaller and lower quality, not recommended for the 4.6B'
	}
};

function weightOptions(model: ModelFamily): WeightOption[] {
	const vs = LM_VARIANTS[model] ?? {};
	return Object.entries(vs)
		.sort(([a], [b]) => (a === 'q8' ? -1 : b === 'q8' ? 1 : a.localeCompare(b)))
		.map(([id, v]) => ({
			id,
			label: VARIANT_NOTES[id]?.label ?? id,
			bytes: v.ar.bytes + v.nar.bytes,
			note: VARIANT_NOTES[id]?.note,
			default: VARIANT_NOTES[id]?.default
		}));
}

const DECODER_INFO = {
	'map-vae': { label: 'YuE2-Vae (m-a-p)', default: true, note: undefined },
	'rs-x3-v1': { label: 'VAE RS x3 v1', default: false, note: 'Ruach Studio default' }
} as const;

function decoderOptions(): DecoderOption[] {
	return (Object.keys(DECODER_INFO) as (keyof typeof DECODER_INFO)[])
		.filter((id) => DECODER_GRAPHS[id])
		.map((id) => ({
			id,
			label: DECODER_INFO[id].label,
			bytes: DECODER_GRAPHS[id]!.bytes,
			note: DECODER_INFO[id].note,
			default: DECODER_INFO[id].default
		}));
}

export const descriptor: BackendDescriptor = {
	id: 'onnx-webgpu',
	label: 'ONNX Runtime Web',
	description:
		'onnxruntime-web on the WebGPU execution provider, running ONNX exports of the models.',
	models: {
		'ftw-4.6b': weightOptions('ftw-4.6b'),
		'yue2-3b': weightOptions('yue2-3b')
	},
	decoders: decoderOptions(),
	create: async () => {
		const { createBackend } = await import('./engine');
		return createBackend();
	}
};
