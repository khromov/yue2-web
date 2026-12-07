import { describe, expect, it } from 'vitest';
import { encodeWav, type WavFormat } from '../yue2/wav';
import { openWav, readWav } from './wav-read';

/** Planar test audio past full scale both ways, with the extremes and a few odd values. */
function planar(frames: number, channels: number): Float32Array {
	const x = new Float32Array(frames * channels);
	for (let i = 0; i < x.length; i++) x[i] = 1.2 * Math.sin(i * 0.37) * Math.cos(i * 0.011);
	x.set([1, -1, 0, 1e-9, -0.5, 2, -2], 0);
	return x;
}

async function wavBytes(x: Float32Array, channels: number, format: WavFormat, rate = 48000) {
	return new Uint8Array(await encodeWav(x, channels, rate, format).arrayBuffer());
}

/** A RIFF/WAVE file from raw chunks. */
function riff(...chunks: [string, Uint8Array][]): Uint8Array {
	const parts: number[] = [];
	for (const [id, body] of chunks) {
		const n = body.length;
		parts.push(
			...[...id].map((c) => c.charCodeAt(0)),
			n & 0xff,
			(n >> 8) & 0xff,
			(n >> 16) & 0xff,
			n >>> 24
		);
		parts.push(...body);
		if (n & 1) parts.push(0);
	}
	const size = 4 + parts.length;
	return Uint8Array.from([
		...[...'RIFF'].map((c) => c.charCodeAt(0)),
		size & 0xff,
		(size >> 8) & 0xff,
		(size >> 16) & 0xff,
		size >>> 24,
		...[...'WAVE'].map((c) => c.charCodeAt(0)),
		...parts
	]);
}

function fmt(o: { format?: number; channels?: number; rate?: number; bits?: number } = {}) {
	const { format = 1, channels = 2, rate = 48000, bits = 24 } = o;
	const b = new Uint8Array(16);
	const v = new DataView(b.buffer);
	v.setUint16(0, format, true);
	v.setUint16(2, channels, true);
	v.setUint32(4, rate, true);
	v.setUint32(8, (rate * channels * bits) / 8, true);
	v.setUint16(12, (channels * bits) / 8, true);
	v.setUint16(14, bits, true);
	return b;
}

describe('readWav', () => {
	for (const [format, channels] of [
		['wav24', 2],
		['wav24', 1],
		['wav16', 2]
	] as const) {
		it(`reads back what encodeWav wrote (${format}, ${channels} ch), to the bit`, async () => {
			const frames = 4801;
			const x = planar(frames, channels);
			const wav = await wavBytes(x, channels, format);
			const audio = readWav(wav.buffer);
			expect(audio.sampleRate).toBe(48000);
			expect(audio.channels).toHaveLength(channels);
			const full = format === 'wav24' ? 8388607 : 32767;
			let worst = 0;
			for (let c = 0; c < channels; c++) {
				const ch = audio.channels[c];
				expect(ch).toHaveLength(frames);
				for (let i = 0; i < frames; i++) {
					const want = Math.max(-1, Math.min(1, x[c * frames + i]));
					worst = Math.max(worst, Math.abs(ch[i] - want));
				}
			}
			// within half a quantization step (plus float32 rounding) of the original
			expect(worst).toBeLessThanOrEqual(0.5 / full + 1e-7);
			// and encoding the decoded audio again gives the same file: no step was lost
			const again = new Float32Array(frames * channels);
			audio.channels.forEach((ch, c) => again.set(ch, c * frames));
			expect(await wavBytes(again, channels, format)).toEqual(wav);
		});
	}

	it('reads a piece at a time the same samples as all at once', async () => {
		const frames = 1000;
		const wav = await wavBytes(planar(frames, 2), 2, 'wav24');
		const whole = readWav(wav).channels;
		const reader = openWav(wav);
		expect([reader.sampleRate, reader.channelCount, reader.frames]).toEqual([48000, 2, frames]);
		for (const [start, count] of [
			[0, 300],
			[300, 300],
			[900, 300], // past the end: only what is there
			[1000, 300]
		]) {
			const piece = reader.read(start, count);
			for (let c = 0; c < 2; c++)
				expect(piece[c]).toEqual(whole[c].subarray(start, Math.min(frames, start + count)));
		}
	});

	it('maps full scale to ±1 and clips the one code below −1', () => {
		const data = Uint8Array.of(0xff, 0xff, 0x7f, 0x00, 0x00, 0x80, 0x01, 0x00, 0x80, 0, 0, 0);
		const { channels } = readWav(riff(['fmt ', fmt({ channels: 1 })], ['data', data]));
		expect([...channels[0]]).toEqual([1, -1, Math.fround(-8388607 / 8388607), 0]);
	});

	it('skips other chunks, odd-sized ones included, and reads a slice of a bigger buffer', () => {
		const data = Uint8Array.of(0x00, 0x40, 0x00, 0xc0); // 16-bit mono: 0x4000, -0x4000
		const file = riff(
			['LIST', Uint8Array.of(1, 2, 3)],
			['fmt ', fmt({ channels: 1, bits: 16 })],
			['data', data]
		);
		const padded = new Uint8Array(file.length + 8);
		padded.set(file, 4);
		const { channels } = readWav(padded.subarray(4, 4 + file.length));
		expect([...channels[0]]).toEqual([0x4000 / 32767, -0x4000 / 32767].map(Math.fround));
	});

	it('refuses what it does not know instead of guessing', () => {
		const data = new Uint8Array(12);
		const cases: [Uint8Array, RegExp][] = [
			[new TextEncoder().encode('ID3 not a wav file'), /Not a WAV/],
			[riff(['fmt ', fmt({ format: 3, bits: 24 })], ['data', data]), /not integer PCM/],
			[riff(['fmt ', fmt({ bits: 8 })], ['data', data]), /bit depth 8/],
			[riff(['fmt ', fmt({ channels: 6 })], ['data', data]), /channel count 6/],
			[riff(['data', data], ['fmt ', fmt()]), /before its format/],
			[riff(['fmt ', fmt()]), /no audio/],
			[riff(['fmt ', fmt()], ['data', data.subarray(0, 5)]), /inside a sample/]
		];
		for (const [file, error] of cases) expect(() => readWav(file)).toThrow(error);
		const whole = riff(['fmt ', fmt()], ['data', data]);
		expect(() => readWav(whole.subarray(0, whole.length - 1))).toThrow(/cut short/);
	});
});
