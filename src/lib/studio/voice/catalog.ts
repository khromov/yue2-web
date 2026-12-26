// The voices that read the words aloud: which languages each speaks, where its files live, and whose
// they are. One for a language, so that nobody downloads what their song has no use for. Plain data,
// so that the page can list them without loading anything.

import type { Lang } from '../lyrics/language';
import type { PinnedFile } from '../pinned-file';
import type { Sex } from './types';

export const VOICE_IDS = ['tiny-voca', 'liltts'] as const;
export type VoiceId = (typeof VOICE_IDS)[number];

export interface VoiceModel {
	id: VoiceId;
	label: string;
	langs: readonly Lang[];
	/** The middle of each of its two voices, MIDI: which octave a tune is sung in goes by it. */
	middle: Readonly<Record<Sex, number>>;
	/** All that it needs, by what its speaker (speakers.ts) calls them. Checked whenever it is read. */
	files: Readonly<Record<string, PinnedFile>>;
	/** In its authors' words. */
	license: string;
	homepage: string;
	/** What else it is made of, and whose that is: the text in i18n/voice.ts. */
	credits: 'cmudict' | 'stresses';
}

const TINY_VOCA = {
	repo: 'n4ze3m/tiny-voca',
	revision: '5fe06641d0afecb3c04bc9faca2cf64d9b2b1600'
};
const LILTTS = {
	repo: 'skypro1111/liltts',
	revision: 'b90c3b40bf8aa8c42d68a0ba4537e8d06c985d84'
};

export const VOICES: Readonly<Record<VoiceId, VoiceModel>> = {
	'tiny-voca': {
		id: 'tiny-voca',
		label: 'tiny-voca',
		langs: ['en'],
		middle: { woman: 60.5, man: 53 },
		files: {
			// graph.ts adds to it in memory, by names that only this very file is known to have
			network: {
				...TINY_VOCA,
				path: 'onnx/model.onnx',
				size: 21386372,
				sha256: 'fe6d918791a15b82e37465981d7f27a070e46b46635e5a3482fc8dff87a1ae46'
			},
			config: {
				...TINY_VOCA,
				path: 'config.json',
				size: 2129,
				sha256: '27bcbf322fc428581f0e959be1c141dd7751c61f4fed5eded326e779b215f69c'
			},
			// CMUdict in the network's own signs
			dictionary: {
				...TINY_VOCA,
				path: 'phonemizer/lexicon.tsv',
				size: 3454357,
				sha256: '3fc930345c6b3cabc533981c4b212fa309eec83913fcdbd42919338270d64b06'
			}
		},
		license: 'Apache-2.0',
		homepage: 'https://huggingface.co/n4ze3m/tiny-voca',
		credits: 'cmudict'
	},
	liltts: {
		id: 'liltts',
		label: 'liltts',
		langs: ['uk'],
		middle: { woman: 58, man: 48 },
		files: {
			network: {
				...LILTTS,
				path: 'web/model.onnx',
				size: 73892291,
				sha256: '8f78004735d0f3f1d068b3f2dfcdc881b2191f4e38458f06c66c176fee5ea05d'
			},
			config: {
				...LILTTS,
				path: 'web/config.json',
				size: 2007,
				sha256: 'd8e462cefd39566ed92d1805d5f7b6e365f4f9d7c73ca25bdc2c71ead62c65a3'
			},
			// which vowel of a word is stressed, for 2.9 million forms
			stresses: {
				...LILTTS,
				path: 'web/stress.bin.gz',
				size: 5360957,
				sha256: '49c4f452e063183c12859caf546d447ddd9268a83146a974c0f2205858cd3e39'
			}
		},
		license: 'MIT',
		homepage: 'https://huggingface.co/skypro1111/liltts',
		credits: 'stresses'
	}
};

/** The voice that speaks a language; null: none does yet, and its lines stay silent. */
export const voiceFor = (lang: Lang): VoiceId | null =>
	VOICE_IDS.find((id) => VOICES[id].langs.includes(lang)) ?? null;

export const voiceFiles = (id: VoiceId): PinnedFile[] => Object.values(VOICES[id].files);

export const voiceBytes = (id: VoiceId): number =>
	voiceFiles(id).reduce((sum, f) => sum + f.size, 0);
