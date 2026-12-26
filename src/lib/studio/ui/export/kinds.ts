// What the studio can hand out, and in which forms.

import type { AudioFormat } from '../../audio/export';
import type { WavFormat } from '../../../yue2/wav';
import type { IconName } from '../kit/icons';
import { LYRICS_STYLES, type LyricsStyle } from './lyrics-text';

export const KINDS = ['mix', 'stems', 'midi', 'lyrics', 'project'] as const;
export type Kind = (typeof KINDS)[number];

/** The two that are sound: made first, listened to, then saved. The others are saved at once. */
export type SoundKind = 'mix' | 'stems';
export const isSound = (kind: Kind): kind is SoundKind => kind === 'mix' || kind === 'stems';

export const KIND_ICONS: Record<Kind, IconName> = {
	mix: 'sound',
	stems: 'stems',
	midi: 'midi',
	lyrics: 'edit',
	project: 'folder'
};

export const MIX_FORMATS = ['wav24', 'wav16', 'mp3'] as const satisfies readonly AudioFormat[];
export const STEM_FORMATS = ['wav24', 'wav16'] as const satisfies readonly WavFormat[];

/** What was chosen last, kept in this browser. */
export interface Choices {
	kind: Kind;
	mix: AudioFormat;
	stems: WavFormat;
	lyrics: LyricsStyle;
}

export const USUAL: Choices = { kind: 'mix', mix: 'wav24', stems: 'wav24', lyrics: 'sections' };

/** From storage: whatever isn't one of the choices there are is the usual one. */
export function readChoices(text: string | null): Choices {
	let raw: Partial<Record<keyof Choices, unknown>> = {};
	try {
		raw = (JSON.parse(text ?? '{}') as typeof raw) ?? {};
	} catch {
		// not ours
	}
	const one = <T>(of: readonly T[], value: unknown, usual: T): T =>
		of.includes(value as T) ? (value as T) : usual;
	return {
		kind: one(KINDS, raw.kind, USUAL.kind),
		mix: one<AudioFormat>(MIX_FORMATS, raw.mix, USUAL.mix),
		stems: one<WavFormat>(STEM_FORMATS, raw.stems, USUAL.stems),
		lyrics: one(LYRICS_STYLES, raw.lyrics, USUAL.lyrics)
	};
}
