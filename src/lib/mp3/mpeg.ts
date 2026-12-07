// MPEG-1 Layer III frame headers, and the Xing header a VBR MP3 needs so that players show its
// real length and can seek in it. Only MPEG-1 (32, 44.1 and 48 kHz): the export never resamples.

/** Sample rates an MPEG-1 MP3 can have. */
export const MPEG1_RATES = [44100, 48000, 32000] as const;
export type Mpeg1Rate = (typeof MPEG1_RATES)[number];

/** kbit/s by bitrate index (0 is free format, 15 is invalid). */
const BITRATES = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];

/** Samples per channel in one MPEG-1 Layer III frame. */
export const FRAME_SAMPLES = 1152;

export interface FrameHeader {
	/** The 32-bit header itself. */
	raw: number;
	bitrate: number;
	sampleRate: Mpeg1Rate;
	channels: 1 | 2;
	/** The whole frame in bytes, header included. */
	length: number;
}

/** The MPEG-1 Layer III frame header at `at`, or null if there is none. */
export function readFrameHeader(b: Uint8Array, at: number): FrameHeader | null {
	if (at + 4 > b.length) return null;
	const raw = ((b[at] << 24) | (b[at + 1] << 16) | (b[at + 2] << 8) | b[at + 3]) >>> 0;
	if (raw >>> 21 !== 0x7ff) return null; // frame sync: 11 set bits
	if (((raw >>> 19) & 3) !== 3 || ((raw >>> 17) & 3) !== 1) return null; // MPEG-1, Layer III
	const bitrate = BITRATES[(raw >>> 12) & 15];
	const sampleRate = MPEG1_RATES[(raw >>> 10) & 3];
	if (!bitrate || !sampleRate) return null;
	const padding = (raw >>> 9) & 1;
	const channels = ((raw >>> 6) & 3) === 3 ? 1 : 2;
	const length = Math.floor((144000 * bitrate) / sampleRate) + padding;
	return { raw, bitrate, sampleRate, channels, length };
}

/** The offset of every frame of a stream that is frames only, back to back. */
export function scanFrames(b: Uint8Array): number[] {
	const offsets: number[] = [];
	let at = 0;
	while (at < b.length) {
		const h = readFrameHeader(b, at);
		if (!h || at + h.length > b.length) throw new Error(`The MP3 stream is broken at byte ${at}.`);
		offsets.push(at);
		at += h.length;
	}
	return offsets;
}

/** LAME's encoder delay in samples (its ENCDELAY); decoders add their own 529 to it. */
export const ENCODER_DELAY = 576;

/** Samples a gapless player drops: the encoder's delay at the start, padding at the end. */
export interface Gapless {
	delay: number;
	padding: number;
}

/** CRC-16 as LAME computes it for its info tag (CRC-16/ARC: reflected 0x8005, starting at 0). */
export function crc16(b: Uint8Array, crc = 0): number {
	for (let i = 0; i < b.length; i++) crc = (crc >>> 8) ^ CRC_TABLE[(crc ^ b[i]) & 0xff];
	return crc;
}

const CRC_TABLE = Uint16Array.from({ length: 256 }, (_, i) => {
	let c = i;
	for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xa001 : c >>> 1;
	return c;
});

/**
 * A silent frame carrying a Xing header (frame count, byte count, a 100-entry seek table) and,
 * given `gapless`, a LAME info tag, for the `stream` of frames at `offsets`, to go right before
 * it. It matches the stream's first frame (rate, channel mode) at 128 kbit/s, as LAME writes it.
 */
export function xingFrame(
	stream: Uint8Array,
	offsets: number[],
	gapless?: Gapless
): Uint8Array<ArrayBuffer> {
	const first = offsets.length ? readFrameHeader(stream, offsets[0]) : null;
	if (!first) throw new Error('The MP3 stream has no frames.');
	// bitrate index 9 (128 kbit/s), no padding, no CRC, mode extension cleared
	const raw = ((first.raw & ~0xf230) | (9 << 12) | 0x10000) >>> 0;
	const length = Math.floor((144000 * 128) / first.sampleRate);
	const out = new Uint8Array(length);
	const v = new DataView(out.buffer);
	v.setUint32(0, raw);
	const at = 4 + (first.channels === 1 ? 17 : 32); // after the (all-zero) side information
	out.set([0x58, 0x69, 0x6e, 0x67], at); // "Xing": variable bitrate
	v.setUint32(at + 4, 0xf); // fields present: frames, bytes, seek table, quality
	v.setUint32(at + 8, offsets.length);
	v.setUint32(at + 12, length + stream.length);
	// entry i: where the frame at i % of the length starts, in 256ths of the audio (as LAME does)
	for (let i = 0; i < 100; i++) {
		const byte = offsets[Math.floor((i * offsets.length) / 100)];
		out[at + 16 + i] = Math.min(255, Math.floor((byte * 256) / stream.length));
	}
	// quality, by LAME's formula 100 − 10·V − q, for V0 and its default q of 3
	v.setUint32(at + 116, 97);
	if (gapless) lameTag(out, at + 120, first, length + stream.length, stream, gapless);
	return out;
}

/** LAME's info tag (revision 0) at `at`: what a gapless player needs, and the two CRCs. */
function lameTag(
	out: Uint8Array,
	at: number,
	first: FrameHeader,
	musicLength: number,
	stream: Uint8Array,
	{ delay, padding }: Gapless
) {
	if (!(delay >= 0 && delay < 4096 && padding >= 0 && padding < 4096))
		throw new Error(`Delay ${delay} or padding ${padding} does not fit the LAME tag.`);
	const v = new DataView(out.buffer, out.byteOffset);
	out.set(
		Array.from('LAME3.100', (c) => c.charCodeAt(0)),
		at
	);
	out[at + 9] = 0x04; // revision 0, VBR method 4 (LAME's default VBR, as with -V)
	// lowpass, ReplayGain, flags and minimum bitrate stay 0: not recorded
	out[at + 21] = delay >> 4;
	out[at + 22] = ((delay & 0xf) << 4) | (padding >> 8);
	out[at + 23] = padding & 0xff;
	// misc: source rate (00 up to 32 kHz, 01 44.1, 10 48) and stereo mode (0 mono, 1 stereo,
	// 2 dual, 3 joint, from the first frame's channel mode)
	const source = first.sampleRate === 48000 ? 2 : first.sampleRate === 44100 ? 1 : 0;
	const stereo = [1, 3, 2, 0][(first.raw >>> 6) & 3];
	out[at + 24] = (source << 6) | (stereo << 2);
	v.setUint32(at + 28, musicLength);
	v.setUint16(at + 32, crc16(stream)); // of the audio frames
	v.setUint16(at + 34, crc16(out.subarray(0, at + 34))); // of this frame up to here
}
