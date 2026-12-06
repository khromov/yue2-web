// Protocol constants of YuE2 (m-a-p/YuE2-3B and goldhub/YuE2-RS-FTW-4.6B share them).
// Source of truth: yue2.cpp src/prompt.h, src/sampling.h, src/pipeline.h
// (ServeurpersoCom/yue2.cpp @ e646d5228911ae1b81ac2a261115a255848ce85f).

export const EOD = 151643; // <|endoftext|>
export const ABC_START = 151847;
export const ABC_END = 151848;
export const MUSIC_START = 151851;
export const MUSIC_END = 151852;

/** Semantic code c (0..32767) is token CODEC_OFFSET + c. */
export const CODEC_OFFSET = 151853;
export const CODEC_SIZE = 32768;

export const VOCAB_SIZE = 184704;
export const CONTEXT = 24576;

export const SAMPLE_RATE = 48000;
export const FRAME_RATE = 25; // semantic tokens / latent frames per second
export const LATENT_DIM = 64;
export const HOP = 1920; // audio samples per latent frame
export const TIME_EMBED_DIM = 256;

export type Phase = 'abc' | 'semantic';

/**
 * The LM-head window a phase samples from: its content range and its end token, which sit next
 * to each other in the vocabulary. Backends compute logits only for rows [row0, row0 + rows).
 *
 *  - abc:      content [0, 151643) + ABC_END (151848)   -> row0 = 0,      rows = 151849
 *  - semantic: content [151853, 184621) + MUSIC_END      -> row0 = 151852, rows = 32769
 */
export interface PhaseWindow {
	lo: number; // first content id
	hi: number; // one past the last content id
	end: number; // end token of the phase
	row0: number;
	rows: number;
}

export const PHASES: Record<Phase, PhaseWindow> = {
	abc: { lo: 0, hi: EOD, end: ABC_END, row0: 0, rows: ABC_END + 1 },
	semantic: {
		lo: CODEC_OFFSET,
		hi: CODEC_OFFSET + CODEC_SIZE,
		end: MUSIC_END,
		row0: MUSIC_END,
		rows: CODEC_OFFSET + CODEC_SIZE - MUSIC_END
	}
};
