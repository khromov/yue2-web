// What there is to know of a finished file: its outline, its loudest sample, how loud it is to the
// ear. Taken from the file itself, as a player decodes it, not from what went into it. Runs in
// measure.worker.ts: a song takes a good part of a second.

import { CancelledError } from '../../../yue2/cancelled';
import { PeakBuilder, type Peaks } from '../../audio/peaks';
import { RATE } from '../../audio/sound';
import { loudness } from '../../make/levels';

export interface SoundFacts {
	seconds: number;
	peaks: Peaks;
	/** The loudest sample, linear. */
	peak: number;
	/** LUFS (ITU-R BS.1770, the whole file); null: it is silent. */
	loudness: number | null;
}

export type MeasureReply = { facts: SoundFacts } | { error: string };

export function measureSound(channels: readonly Float32Array[]): SoundFacts {
	const builder = new PeakBuilder();
	builder.add(channels);
	let peak = 0;
	for (const ch of channels) for (const x of ch) if (Math.abs(x) > peak) peak = Math.abs(x);
	const level = loudness(channels);
	return {
		seconds: (channels[0]?.length ?? 0) / RATE,
		peaks: builder.peaks(),
		peak,
		// loudness() takes the mean of the sides, to compare a mono sound with a stereo one: the
		// standard adds them up, and counts from 0.691 dB lower
		loudness: level === null ? null : level + 10 * Math.log10(channels.length) - 0.691
	};
}

/** A sound file's facts. Rejects when the browser can't decode it, or the signal fires. */
export async function measureFile(file: Blob, signal?: AbortSignal): Promise<SoundFacts> {
	const ctx = new OfflineAudioContext(1, 1, RATE);
	const audio = await ctx.decodeAudioData(await file.arrayBuffer());
	if (signal?.aborted) throw new CancelledError();
	const channels = Array.from({ length: audio.numberOfChannels }, (_, c) =>
		audio.getChannelData(c).slice()
	);
	const worker = new Worker(new URL('./measure.worker.ts', import.meta.url), { type: 'module' });
	try {
		return await new Promise((resolve, reject) => {
			signal?.addEventListener('abort', () => reject(new CancelledError()), { once: true });
			worker.onmessage = ({ data }: MessageEvent<MeasureReply>) =>
				'facts' in data ? resolve(data.facts) : reject(new Error(data.error));
			worker.onerror = (e) => {
				e.preventDefault();
				reject(new Error(e.message || 'The file could not be measured.'));
			};
			worker.postMessage(
				channels,
				channels.map((ch) => ch.buffer)
			);
		});
	} finally {
		worker.terminate();
	}
}

/** What streaming services play songs at, about (LUFS). */
const STREAMED = -14;

/** How loud a song is beside most songs there. */
export type BesideOthers = 'louder' | 'alike' | 'quieter' | 'muchQuieter';

/** A song that is two decibels off is not heard as another level; seven is half as loud, nearly. */
export function besideOthers(lufs: number): BesideOthers {
	const off = lufs - STREAMED;
	if (off > 2) return 'louder';
	if (off >= -2) return 'alike';
	return off >= -7 ? 'quieter' : 'muchQuieter';
}
