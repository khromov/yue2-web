// The real encoder (LAME in WebAssembly) runs in Node, so the whole WAV → MP3 path is checked here.
import { describe, expect, it } from 'vitest';
import { encodeWav } from '../yue2/wav';
import { ENCODER, wavToMp3 } from './encode';
import { ENCODER_DELAY, FRAME_SAMPLES, crc16, readFrameHeader, scanFrames } from './mpeg';

/** Planar test audio: a different chord per channel, with a little noise, at 0.6 of full scale. */
function music(frames: number, channels: number, rate: number): Float32Array {
	const x = new Float32Array(frames * channels);
	let s = 7;
	for (let c = 0; c < channels; c++) {
		for (let i = 0; i < frames; i++) {
			s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
			const t = i / rate;
			const f = c ? [330, 415, 494] : [220, 277, 330];
			x[c * frames + i] =
				0.2 * f.reduce((a, hz) => a + Math.sin(2 * Math.PI * hz * t), 0) +
				0.02 * (s / 2 ** 32 - 0.5);
		}
	}
	return x;
}

async function wav(frames: number, channels: number, rate: number, format: 'wav16' | 'wav24') {
	const blob = encodeWav(music(frames, channels, rate), channels, rate, format);
	return blob.arrayBuffer();
}

/** The ID3v2.3 tag at the start: its total size and its frames' bodies by id. */
function readId3(b: Uint8Array) {
	expect(String.fromCharCode(...b.subarray(0, 3))).toBe('ID3');
	expect([b[3], b[4]]).toEqual([3, 0]);
	const size = (b[6] << 21) | (b[7] << 14) | (b[8] << 7) | b[9];
	const frames = new Map<string, Uint8Array>();
	for (let at = 10; at < 10 + size;) {
		const id = String.fromCharCode(...b.subarray(at, at + 4));
		const n = new DataView(b.buffer, b.byteOffset).getUint32(at + 4);
		frames.set(id, b.subarray(at + 10, at + 10 + n));
		at += 10 + n;
	}
	return { size: 10 + size, frames };
}

/** A text frame's value (encoding byte, then Latin-1 or UTF-16 with BOM). */
function textOf(body: Uint8Array): string {
	if (body[0] === 0) return String.fromCharCode(...body.subarray(1));
	expect([body[0], body[1], body[2]]).toEqual([1, 0xff, 0xfe]);
	return new TextDecoder('utf-16le').decode(body.subarray(3));
}

describe('wavToMp3', () => {
	it('makes a tagged, seekable VBR V0 MP3 at 48 kHz stereo, as long as the WAV', async () => {
		const rate = 48000;
		const n = Math.round(rate * 5.3);
		const progress: number[] = [];
		const title = 'Breathe on me — дихай на мене…';
		const mp3 = await wavToMp3(
			await wav(n, 2, rate, 'wav24'),
			{ title, comment: 'yue2-web · music seed 1 · sound seed 2' },
			(f) => progress.push(f)
		);

		// ID3v2.3: title (UTF-16, it is not Latin-1), encoder, length, comment (Latin-1, it fits)
		const tag = readId3(mp3);
		expect(textOf(tag.frames.get('TIT2')!)).toBe(title);
		expect(textOf(tag.frames.get('TSSE')!)).toBe(ENCODER);
		expect(textOf(tag.frames.get('TLEN')!)).toBe('5300');
		const comm = tag.frames.get('COMM')!;
		expect([comm[0], String.fromCharCode(...comm.subarray(1, 4)), comm[4]]).toEqual([0, 'eng', 0]);
		expect(String.fromCharCode(...comm.subarray(5))).toBe('yue2-web · music seed 1 · sound seed 2');

		// then a Xing frame: an MPEG-1 Layer III frame sync, "Xing" after the stereo side info
		const audio = mp3.subarray(tag.size);
		expect([audio[0], audio[1] & 0xe0]).toEqual([0xff, 0xe0]);
		const xing = readFrameHeader(audio, 0)!;
		expect(xing).toMatchObject({ sampleRate: 48000, channels: 2, bitrate: 128 });
		expect(String.fromCharCode(...audio.subarray(36, 40))).toBe('Xing');
		const v = new DataView(audio.buffer, audio.byteOffset);
		const count = v.getUint32(36 + 8);
		expect(v.getUint32(36 + 4)).toBe(0xf); // frames, bytes, seek table, quality
		expect(v.getUint32(36 + 12)).toBe(audio.length);

		// then exactly `count` frames, all 48 kHz stereo, at more than one bitrate (VBR)
		const stream = audio.subarray(xing.length);
		const offsets = scanFrames(stream);
		expect(offsets).toHaveLength(count);

		// seek table: entry i, read as a byte position (in 256ths of the audio), lands at most
		// 1/256 of the audio before the frame that starts i % of the way through the song
		const toc = [...audio.subarray(36 + 16, 36 + 116)];
		toc.forEach((entry, i) => {
			const target = offsets[Math.floor((i * count) / 100)];
			const at = (entry * stream.length) / 256;
			expect(at).toBeLessThanOrEqual(target);
			expect(target - at).toBeLessThan(stream.length / 256);
		});

		// LAME info tag: encoder delay and padding for gapless players, and its two CRCs
		const lame = 36 + 120;
		expect(String.fromCharCode(...audio.subarray(lame, lame + 9))).toBe('LAME3.100');
		const delay = (audio[lame + 21] << 4) | (audio[lame + 22] >> 4);
		const padding = ((audio[lame + 22] & 0xf) << 8) | audio[lame + 23];
		expect(delay).toBe(ENCODER_DELAY);
		expect(delay + n + padding).toBe(count * FRAME_SAMPLES);
		expect(padding).toBeGreaterThanOrEqual(576); // LAME pads its last frame by 576 to 1727
		expect(padding).toBeLessThan(576 + FRAME_SAMPLES);
		expect(audio[lame + 24] >> 6).toBe(2); // source rate: 48 kHz
		expect(v.getUint32(lame + 28)).toBe(audio.length);
		expect(v.getUint16(lame + 32)).toBe(crc16(stream));
		expect(v.getUint16(lame + 34)).toBe(crc16(audio.subarray(0, lame + 34)));
		expect(lame + 34).toBe(190); // the first 190 bytes, as the tag's specification says
		const headers = offsets.map((at) => readFrameHeader(stream, at)!);
		expect(headers.every((h) => h.sampleRate === 48000 && h.channels === 2)).toBe(true);
		expect(new Set(headers.map((h) => h.bitrate)).size).toBeGreaterThan(1);
		const kbps = (stream.length * 8) / (n / rate) / 1000;
		expect(kbps).toBeGreaterThan(96);
		expect(kbps).toBeLessThanOrEqual(320);

		// the length the Xing header gives: the WAV's, plus LAME's start delay and end padding
		// (together between one and two frames)
		const extra = count * FRAME_SAMPLES - n;
		expect(extra).toBeGreaterThan(0);
		expect(extra).toBeLessThanOrEqual(2 * FRAME_SAMPLES);

		expect(progress.at(-1)).toBe(1);
		expect(progress.every((p, i) => i === 0 || p > progress[i - 1])).toBe(true);
	});

	it('keeps a mono 44.1 kHz 16-bit WAV mono at 44.1 kHz', async () => {
		const n = 44100;
		const mp3 = await wavToMp3(await wav(n, 1, 44100, 'wav16'));
		const tag = readId3(mp3);
		expect(tag.frames.has('TIT2')).toBe(false);
		const audio = mp3.subarray(tag.size);
		const xing = readFrameHeader(audio, 0)!;
		expect(xing).toMatchObject({ sampleRate: 44100, channels: 1 });
		expect(String.fromCharCode(...audio.subarray(21, 25))).toBe('Xing'); // mono side info: 17 bytes
		const stream = audio.subarray(xing.length);
		const offsets = scanFrames(stream);
		expect(offsets.every((at) => readFrameHeader(stream, at)!.channels === 1)).toBe(true);
		const extra = offsets.length * FRAME_SAMPLES - n;
		expect(extra > 0 && extra <= 2 * FRAME_SAMPLES).toBe(true);
		// the LAME tag follows the shorter side info: 44.1 kHz source, mono
		const lame = 21 + 120;
		expect(String.fromCharCode(...audio.subarray(lame, lame + 9))).toBe('LAME3.100');
		expect([audio[lame + 24] >> 6, (audio[lame + 24] >> 2) & 7]).toEqual([1, 0]);
		const tagCrc = new DataView(audio.buffer, audio.byteOffset).getUint16(lame + 34);
		expect(tagCrc).toBe(crc16(audio.subarray(0, lame + 34)));
	});

	it("computes LAME's CRC-16 (CRC-16/ARC)", () => {
		expect(crc16(new TextEncoder().encode('123456789'))).toBe(0xbb3d);
		expect(crc16(new Uint8Array(0))).toBe(0);
	});

	it('refuses a rate MPEG-1 does not have rather than resample', async () => {
		await expect(wavToMp3(await wav(2205, 2, 22050, 'wav24'))).rejects.toThrow(/22050 Hz/);
	});
});
