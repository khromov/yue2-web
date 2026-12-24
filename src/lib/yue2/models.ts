// Where model files live. Revisions are pinned so a cached file never silently changes.
//
// Local testing: setModelBaseOverride('http://localhost:8090') makes every Hugging Face file
// resolve to `${base}/${repo}/${path}` instead (serve a folder laid out as <repo>/<path> with
// CORS and Range support, e.g. `npx http-server ~/yue2-models --cors -p 8090`). The override is
// also read from the `models` URL query parameter or localStorage key `yue2.modelBase`.

import type { DecoderId, ModelFamily } from './backend';

export interface HFFile {
	repo: string;
	revision: string;
	path: string;
	size: number;
}

export interface ModelInfo {
	id: ModelFamily;
	label: string;
	params: string;
	layers: number;
	license: string;
	homepage: string;
	description: string;
}

export const MODELS: Record<ModelFamily, ModelInfo> = {
	'ftw-4.6b': {
		id: 'ftw-4.6b',
		label: 'YuE2-RS-FTW-4.6B',
		params: '4.6B',
		layers: 38,
		license: 'CC BY-NC-SA 4.0',
		homepage: 'https://huggingface.co/goldhub/YuE2-RS-FTW-4.6B_v2',
		description:
			'Ruach Studio’s depth-upscaled YuE2 (38 layers), trained further on 6,648 h of music.'
	},
	'yue2-3b': {
		id: 'yue2-3b',
		label: 'YuE2-3B (base)',
		params: '3.6B',
		layers: 28,
		license: 'CC BY-NC 4.0',
		homepage: 'https://huggingface.co/m-a-p/YuE2-3B',
		description: 'The original lyrics-to-song model by m-a-p (28 layers).'
	}
};

export const DECODERS: Record<DecoderId, { label: string; license: string; homepage: string }> = {
	'map-vae': {
		label: 'YuE2-Vae (m-a-p)',
		license: 'CC BY-NC 4.0',
		homepage: 'https://huggingface.co/m-a-p/YuE2-Vae'
	},
	'rs-x3-v1': {
		label: 'VAE RS x3 v1 (Ruach Studio)',
		license: 'CC BY-NC 4.0',
		homepage: 'https://huggingface.co/goldhub/YuE2-VAE-RS-x3'
	},
	'rs-x3-v2': {
		label: 'VAE RS x3 v2 (Ruach Studio)',
		license: 'CC BY-NC 4.0',
		homepage: 'https://huggingface.co/goldhub/YuE2-VAE-RS-x3'
	},
	'rs-256': {
		label: 'VAE RS 256 (Ruach Studio)',
		license: 'CC BY-NC 4.0',
		homepage: 'https://huggingface.co/goldhub/YuE2-VAE-RS-x3'
	}
};

// Official GGUF files (used by the webgpu-gguf engine). The 4.6B's are v2: the same file names as
// v1 (goldhub/YuE2-RS-FTW-4.6B), the same music tower, a retrained sound tower.
export const GGUF = {
	'ftw-4.6b': {
		Q6_K: {
			repo: 'goldhub/YuE2-RS-FTW-4.6B_v2',
			revision: 'e83aaaa23bacc1a7b35aa727f97577aebc45cb89',
			path: 'YuE2-RS-FTW-4.6B-Q6_K.gguf',
			size: 3769449824
		},
		Q8_0: {
			repo: 'goldhub/YuE2-RS-FTW-4.6B_v2',
			revision: 'e83aaaa23bacc1a7b35aa727f97577aebc45cb89',
			path: 'YuE2-RS-FTW-4.6B-Q8_0.gguf',
			size: 4880144736
		}
	},
	'yue2-3b': {
		Q6_K: {
			repo: 'Serveurperso/YuE2-GGUF',
			revision: 'e630f2b8f6aedf8254c3186438633c1b5eeaf80a',
			path: 'YuE2-3B-Q6_K.gguf',
			size: 2943331072
		},
		Q8_0: {
			repo: 'Serveurperso/YuE2-GGUF',
			revision: 'e630f2b8f6aedf8254c3186438633c1b5eeaf80a',
			path: 'YuE2-3B-Q8_0.gguf',
			size: 3810232064
		}
	}
} satisfies Record<ModelFamily, Record<string, HFFile>>;

const VAE_RS = {
	repo: 'goldhub/YuE2-VAE-RS-x3',
	revision: 'bbe142eb29d7de26b1a9a713dfa723822fdfc6c4'
};

/**
 * Each decoder's files (used by the webgpu-gguf engine). The 256 chain is two networks, published
 * as safetensors only: D256, the decoder, and then U1, the latent upscaler in front of it.
 */
export const DECODER_FILES = {
	'map-vae': [
		{
			repo: 'Serveurperso/YuE2-GGUF',
			revision: 'e630f2b8f6aedf8254c3186438633c1b5eeaf80a',
			path: 'YuE2-Vae-F32.gguf',
			size: 530497344
		}
	],
	'rs-x3-v1': [
		{
			repo: 'goldhub/YuE2-VAE-RS-x3',
			revision: '34fffc5d08d7f0595a0ec6b9405b4e1aded70803',
			path: 'VAE-RS/YuE2-VAE-RS-x3_v1-F32.gguf',
			size: 803056768
		}
	],
	'rs-x3-v2': [{ ...VAE_RS, path: 'VAE-RS/YuE2-VAE-RS-x3_v2-F32.gguf', size: 803056768 }],
	'rs-256': [
		{ ...VAE_RS, path: 'VAE-RS/YuE2-VAE-RS-D256_v1_60K.safetensors', size: 813032752 },
		{ ...VAE_RS, path: 'VAE-RS/YuE2-VAE-RS-U1_v1_165K.safetensors', size: 39327328 }
	]
} satisfies Record<DecoderId, HFFile[]>;

// Tokenizer (identical in both model repos, sha256 b2b1b8df…)
export const TOKENIZER: HFFile = {
	repo: 'm-a-p/YuE2-3B',
	revision: '8f24312f187763b9854adeec87e437e2b03bbff1',
	path: 'qwen.tiktoken',
	size: 2561218
};

/** localStorage key of a model mirror set in the Storage dialog (src/app.html reads it too). */
export const MODEL_BASE_KEY = 'yue2.modelBase';
let override: string | null = null;
let overrideRead = false;

/**
 * The model mirror in effect: a link's ?models= (in `search`), else the one saved in the Storage
 * dialog (`readSaved`). A link's only counts for a mirror on this machine: a crafted link must
 * not send the app to someone else's weights; a saved one is the user's own. Each is read on its
 * own, so blocked storage keeps the link's (src/app.html holds the page for either, alike).
 */
export function modelMirror(
	search: string,
	readSaved: () => string | null | undefined
): string | null {
	let mirror: string | null = null;
	try {
		const q = new URLSearchParams(search).get('models');
		if (q && isLoopback(q)) mirror = q;
	} catch {
		/* not a query string */
	}
	if (!mirror) {
		try {
			mirror = readSaved() || null;
		} catch {
			/* storage blocked */
		}
	}
	return mirror?.replace(/\/+$/, '') || null;
}

function readOverride(): string | null {
	if (overrideRead) return override;
	overrideRead = true;
	override = modelMirror(globalThis.location?.search ?? '', () =>
		globalThis.localStorage?.getItem(MODEL_BASE_KEY)
	);
	return override;
}

/** Is this URL on this machine (localhost, 127.0.0.0/8 or [::1])? */
export function isLoopback(url: string): boolean {
	try {
		const host = new URL(url).hostname;
		return host === 'localhost' || host === '[::1]' || /^127(\.\d{1,3}){3}$/.test(host);
	} catch {
		return false;
	}
}

/** Point every model URL at a local mirror (`${base}/${repo}/${path}`); null restores Hugging Face. */
export function setModelBaseOverride(base: string | null) {
	override = base ? base.replace(/\/+$/, '') : null;
	overrideRead = true;
	try {
		if (override) globalThis.localStorage?.setItem(MODEL_BASE_KEY, override);
		else globalThis.localStorage?.removeItem(MODEL_BASE_KEY);
	} catch {
		/* workers have no localStorage */
	}
}

export function getModelBaseOverride(): string | null {
	return readOverride();
}

export function hfUrl(f: HFFile): string {
	const base = readOverride();
	return base ? `${base}/${f.repo}/${f.path}` : hubUrl(f);
}

/** The file on Hugging Face, whatever mirror is set: only these are ever cached (storage.ts). */
export function hubUrl(f: HFFile): string {
	return `https://huggingface.co/${f.repo}/resolve/${f.revision}/${f.path}`;
}

export function isOverridden(url: string): boolean {
	const base = readOverride();
	return !!base && url.startsWith(base + '/');
}
