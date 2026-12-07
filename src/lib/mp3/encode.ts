// A take's WAV to an MP3: LAME VBR V0 at the take's own rate and channels. Runs in mp3.worker.ts
// (and in Node, for the tests). LAME (LGPL, see THIRD_PARTY_NOTICES.md) is imported on first
// use, so the bundler keeps it in a chunk of its own that only this worker loads.

import { id3v2 } from './id3';
import {
	ENCODER_DELAY,
	FRAME_SAMPLES,
	MPEG1_RATES,
	scanFrames,
	xingFrame,
	type Mpeg1Rate
} from './mpeg';
import { openWav } from './wav-read';

/** LAME's VBR quality 0 (`lame -V 0`): its best VBR setting, typically 220–260 kbit/s on music. */
export const VBR_QUALITY = 0;
/**
 * Gain before encoding: −1 dB. Takes are normalized to full scale, and MP3's filtering overshoots
 * it (decoded peaks of about 1.02 at 0 dB, so clipped samples); a decibel of headroom keeps the
 * decoded audio below full scale.
 */
export const GAIN = 10 ** (-1 / 20);
/** For the tag's encoder field. */
export const ENCODER = 'LAME 3.100 -V 0, -1 dB';

export interface Mp3Meta {
	title?: string;
	comment?: string;
}

/** Samples per channel given to LAME per call: 64 MP3 frames, about 1.5 s at 48 kHz. */
const CHUNK = FRAME_SAMPLES * 64;

/** Encode a PCM WAV (as written by encodeWav) to a tagged VBR MP3. */
export async function wavToMp3(
	wav: ArrayBuffer | Uint8Array,
	meta: Mp3Meta = {},
	onProgress?: (fraction: number) => void
): Promise<Uint8Array<ArrayBuffer>> {
	const pcm = openWav(wav);
	const { sampleRate, frames: n } = pcm;
	if (!MPEG1_RATES.includes(sampleRate as Mpeg1Rate))
		throw new Error(`MP3 export needs 32, 44.1 or 48 kHz audio, not ${sampleRate} Hz.`);
	if (!n) throw new Error('The take has no audio.');

	const { createMp3Encoder } = await import('./lame');
	const encoder = await createMp3Encoder();
	encoder.configure({
		channels: pcm.channelCount as 1 | 2,
		sampleRate,
		vbrQuality: VBR_QUALITY,
		outputSampleRate: sampleRate as Mpeg1Rate // LAME would pick a rate itself: keep the take's
	});
	const parts: Uint8Array[] = [];
	for (let i = 0; i < n; i += CHUNK) {
		// decoded a piece at a time (a whole song as floats would be 4/3 of the WAV again)
		const piece = pcm.read(i, CHUNK);
		for (const ch of piece) for (let k = 0; k < ch.length; k++) ch[k] *= GAIN;
		// the encoder owns the returned bytes until its next call: copy them
		parts.push(encoder.encode(piece).slice());
		onProgress?.(Math.min(n, i + CHUNK) / n);
	}
	parts.push(encoder.finalize().slice());

	const stream = concat(parts);
	const offsets = scanFrames(stream);
	// LAME's delay and the padding that fills its last frame, for gapless players to drop
	const padding = offsets.length * FRAME_SAMPLES - ENCODER_DELAY - n;
	const xing = xingFrame(stream, offsets, { delay: ENCODER_DELAY, padding });
	const tag = id3v2({
		title: meta.title,
		encoder: ENCODER,
		lengthMs: (n / sampleRate) * 1000,
		comment: meta.comment
	});
	return concat([tag, xing, stream]);
}

function concat(parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
	const out = new Uint8Array(parts.reduce((sum, p) => sum + p.length, 0));
	let at = 0;
	for (const p of parts) {
		out.set(p, at);
		at += p.length;
	}
	return out;
}
