// A sound file the browser can read (WAV, MP3, AAC, FLAC, Ogg; which ones differs) as the studio
// keeps sounds: 48 kHz, one or two channels.

import { trueChannels } from '../audio/recording';
import { RATE } from '../audio/sound';
import { CodedError } from './errors';

export interface Decoded {
	/** All of the left channel, then all of the right. */
	planar: Float32Array;
	channels: 1 | 2;
}

/** Past this it would not fit in memory beside the rest: 20 minutes in stereo are 460 MB. */
const LONGEST = 20 * 60;

export async function decodeSound(file: Blob): Promise<Decoded> {
	if (typeof OfflineAudioContext === 'undefined') throw new CodedError('no-sound');
	// a context of one frame: only its rate counts, to which the file is resampled
	const ctx = new OfflineAudioContext(2, 1, RATE);
	let sound: AudioBuffer;
	try {
		sound = await ctx.decodeAudioData(await file.arrayBuffer());
	} catch (e) {
		throw new CodedError('not-audio', e instanceof Error ? e.message : String(e));
	}
	if (!sound.length) throw new CodedError('not-audio', 'It is empty.');
	if (sound.duration > LONGEST) throw new CodedError('sound-too-long');
	return planarOf(
		// more than two: the front pair is what a stereo listener gets
		Array.from({ length: Math.min(2, sound.numberOfChannels) }, (_, c) => sound.getChannelData(c))
	);
}

/** One array for the store; a stereo sound that is one microphone twice becomes mono. */
export function planarOf(sides: Float32Array[]): Decoded {
	const channels = trueChannels(sides);
	if (channels.length === 1) return { planar: channels[0], channels: 1 };
	const n = channels[0].length;
	const planar = new Float32Array(2 * n);
	planar.set(channels[0]);
	planar.set(channels[1], n);
	return { planar, channels: 2 };
}

/** A file's name without its ending, for a track. */
export const nameOf = (file: { name: string }): string =>
	file.name
		.replace(/\.[^.]{1,5}$/, '')
		.trim()
		.slice(0, 80);
