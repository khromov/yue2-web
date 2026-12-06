import type {
	BackendDescriptor,
	DecoderOption,
	ModelFamily,
	WeightOption
} from '../../yue2/backend';
import { DECODER_GRAPHS, LM_VARIANTS } from './catalog';

/**
 * Where the ONNX exports (tools/onnx/) are hosted: public model repos on Hugging Face, revisions
 * pinned to the upload commits so a cached file never silently changes. A local mirror laid out as
 * `<repo>/<path>` works with `?models=http://localhost:8091`.
 */
export const ONNX_HF_OWNER = 'skhromov';
export const ONNX_REPOS = {
	'yue2-3b': {
		repo: `${ONNX_HF_OWNER}/YuE2-3B-ONNX-WebGPU`,
		revision: '98bc4c7f9ff58a7192d9afcb20136d148e1e2063'
	},
	'ftw-4.6b': {
		repo: `${ONNX_HF_OWNER}/YuE2-RS-FTW-4.6B-ONNX-WebGPU`,
		revision: '6bc91f559d2658e1f768b577fdf00913363cc501'
	},
	decoders: {
		repo: `${ONNX_HF_OWNER}/YuE2-Decoders-ONNX-WebGPU`,
		revision: '902cb5e1ddbf5675ce9d02b112b970d252868dca'
	}
} as const;

const VARIANT_NOTES: Record<string, { label: string; note: string; default?: boolean }> = {
	q8: {
		label: 'int8',
		note: '8-bit weights in blocks of 32 (as GGUF Q8_0); recommended',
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
