// A strict reader for the WAV files this app writes (../yue2/wav.ts encodeWav): RIFF/WAVE,
// integer PCM, 16 or 24 bits, mono or stereo. Anything else is refused, not guessed at.

export interface PcmAudio {
	sampleRate: number;
	/** One array per channel, samples in [-1, 1]. */
	channels: Float32Array[];
}

export interface WavReader {
	sampleRate: number;
	channelCount: number;
	/** Samples per channel. */
	frames: number;
	/** Frames [start, start + count) as one array per channel: a piece at a time, not all at once. */
	read(start: number, count: number): Float32Array[];
}

/** Decode a whole PCM WAV to float samples. */
export function readWav(wav: ArrayBuffer | Uint8Array): PcmAudio {
	const r = openWav(wav);
	return { sampleRate: r.sampleRate, channels: r.read(0, r.frames) };
}

/**
 * Check a PCM WAV's header and return a reader of its samples as floats, undoing encodeWav's
 * scaling (round(x · (2^(bits−1) − 1))).
 */
export function openWav(wav: ArrayBuffer | Uint8Array): WavReader {
	const b = wav instanceof Uint8Array ? wav : new Uint8Array(wav);
	const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
	const id = (at: number) => String.fromCharCode(b[at], b[at + 1], b[at + 2], b[at + 3]);
	if (b.length < 12 || id(0) !== 'RIFF' || id(8) !== 'WAVE') throw new Error('Not a WAV file.');

	let fmt: { channels: number; sampleRate: number; bits: number } | null = null;
	let data: { at: number; size: number } | null = null;
	for (let at = 12; !data && at + 8 <= b.length;) {
		const chunk = id(at);
		const size = v.getUint32(at + 4, true);
		const body = at + 8;
		if (body + size > b.length) throw new Error(`The WAV file is cut short (in "${chunk}").`);
		if (chunk === 'fmt ') {
			if (size < 16) throw new Error('The WAV format chunk is too short.');
			const format = v.getUint16(body, true);
			const channels = v.getUint16(body + 2, true);
			const sampleRate = v.getUint32(body + 4, true);
			const byteRate = v.getUint32(body + 8, true);
			const blockAlign = v.getUint16(body + 12, true);
			const bits = v.getUint16(body + 14, true);
			if (format !== 1) throw new Error(`Unsupported WAV encoding ${format} (not integer PCM).`);
			if (channels !== 1 && channels !== 2)
				throw new Error(`Unsupported WAV channel count ${channels}.`);
			if (bits !== 16 && bits !== 24) throw new Error(`Unsupported WAV bit depth ${bits}.`);
			if (
				!sampleRate ||
				blockAlign !== (channels * bits) / 8 ||
				byteRate !== sampleRate * blockAlign
			)
				throw new Error('The WAV format chunk is inconsistent.');
			fmt = { channels, sampleRate, bits };
		} else if (chunk === 'data') {
			if (!fmt) throw new Error('The WAV data comes before its format.');
			data = { at: body, size };
		}
		at = body + size + (size & 1); // chunks are padded to an even length
	}
	if (!fmt || !data) throw new Error('The WAV file has no audio.');

	const width = fmt.bits / 8;
	const block = fmt.channels * width;
	if (data.size % block) throw new Error('The WAV audio ends inside a sample.');
	const frames = data.size / block;
	const full = 2 ** (fmt.bits - 1) - 1; // encodeWav's full scale: 32767 or 8388607
	const channelCount = fmt.channels;
	const audioAt = data.at;
	const read = (start: number, count: number) => {
		const n = Math.max(0, Math.min(count, frames - start));
		const out = Array.from({ length: channelCount }, () => new Float32Array(n));
		let p = audioAt + start * block;
		for (let i = 0; i < n; i++) {
			for (let c = 0; c < channelCount; c++, p += width) {
				const q =
					width === 3
						? ((b[p] | (b[p + 1] << 8) | (b[p + 2] << 16)) << 8) >> 8
						: v.getInt16(p, true);
				// the most negative code is one step past −1: clip it, as encodeWav clipped its input
				out[c][i] = q < -full ? -1 : q / full;
			}
		}
		return out;
	};
	return { sampleRate: fmt.sampleRate, channelCount, frames, read };
}
