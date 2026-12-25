// The studio's sound files: 24-bit PCM WAV at 48 kHz with a header of one fixed length, so that any
// stretch of samples can be read without parsing or loading the file. What the samples were divided
// by (Asset.scale) is in a chunk of its own, 'yue2', which other programs skip.

export const HEADER_BYTES = 60;
export const WAV_RATE = 48000;
const FULL = 8388607;
/** +60 dB: louder than this is no music, and is clipped. */
const MAX_SCALE = 1000;
const MAX_DATA = 0xffffffff - HEADER_BYTES;

export interface WavInfo {
	channels: 1 | 2;
	/** Samples a channel. */
	frames: number;
	scale: number;
}

export function wavBytes(info: Pick<WavInfo, 'channels' | 'frames'>): number {
	return HEADER_BYTES + info.frames * info.channels * 3;
}

export function wavHeader({ channels, frames, scale }: WavInfo): Uint8Array<ArrayBuffer> {
	const block = channels * 3;
	const data = frames * block;
	if (data > MAX_DATA) throw new Error('A sound this long does not fit a WAV file.');
	const out = new Uint8Array(HEADER_BYTES);
	const v = new DataView(out.buffer);
	const text = (at: number, s: string) => {
		for (let i = 0; i < 4; i++) out[at + i] = s.charCodeAt(i);
	};
	text(0, 'RIFF');
	v.setUint32(4, HEADER_BYTES - 8 + data, true);
	text(8, 'WAVE');
	text(12, 'fmt ');
	v.setUint32(16, 16, true);
	v.setUint16(20, 1, true); // PCM
	v.setUint16(22, channels, true);
	v.setUint32(24, WAV_RATE, true);
	v.setUint32(28, WAV_RATE * block, true);
	v.setUint16(32, block, true);
	v.setUint16(34, 24, true);
	text(36, 'yue2');
	v.setUint32(40, 8, true);
	v.setFloat64(44, scale, true);
	text(52, 'data');
	v.setUint32(56, data, true);
	return out;
}

/** The header of a file of `size` bytes, or null unless it is one of ours and the file is whole. */
export function parseWavHeader(head: Uint8Array, size: number): WavInfo | null {
	if (head.length < HEADER_BYTES) return null;
	const v = new DataView(head.buffer, head.byteOffset, HEADER_BYTES);
	const channels = v.getUint16(22, true);
	if (channels !== 1 && channels !== 2) return null;
	const scale = v.getFloat64(44, true);
	if (!(scale >= 1 && scale <= MAX_SCALE)) return null;
	const frames = v.getUint32(56, true) / (channels * 3);
	if (!Number.isInteger(frames)) return null;
	const info: WavInfo = { channels, frames, scale };
	if (wavBytes(info) !== size || size > 0xffffffff) return null;
	// Everything else in it is given by these three
	const expected = wavHeader(info);
	return expected.every((b, i) => b === head[i]) ? info : null;
}

/** What to divide samples by for all of them to be within 1; samples that are no numbers aside. */
export function scaleFor(samples: Float32Array): number {
	let peak = 1;
	for (let i = 0; i < samples.length; i++) {
		const x = Math.abs(samples[i]);
		if (x > peak && x < Infinity) peak = x;
	}
	return Math.min(peak, MAX_SCALE);
}

/** Frames [from, from + count) of planar audio ([ch0..., ch1...]) as the file has them. */
export function encodeFrames(
	planar: Float32Array,
	info: WavInfo,
	from: number,
	count: number
): Uint8Array<ArrayBuffer> {
	const { channels, frames, scale } = info;
	const out = new Uint8Array(count * channels * 3);
	const gain = FULL / scale;
	for (let c = 0; c < channels; c++) {
		let x = c * frames + from;
		for (let at = c * 3; at < out.length; at += channels * 3) {
			const q = Math.round(planar[x++] * gain);
			// NaN fails the comparison, and is silence as an infinite sample is
			const s = Math.abs(q) < Infinity ? Math.max(-FULL, Math.min(FULL, q)) : 0;
			out[at] = s;
			out[at + 1] = s >> 8;
			out[at + 2] = s >> 16;
		}
	}
	return out;
}

/** Those bytes as the samples were before they were stored, one array a channel. */
export function decodeFrames(
	bytes: Uint8Array,
	{ channels, scale }: Pick<WavInfo, 'channels' | 'scale'>
): Float32Array<ArrayBuffer>[] {
	const block = channels * 3;
	const frames = Math.floor(bytes.length / block);
	const gain = scale / FULL;
	return Array.from({ length: channels }, (_, c) => {
		const out = new Float32Array(frames);
		for (let i = 0, at = c * 3; i < frames; i++, at += block) {
			out[i] = (((bytes[at] | (bytes[at + 1] << 8) | (bytes[at + 2] << 16)) << 8) >> 8) * gain;
		}
		return out;
	});
}
