import { describe, expect, it } from 'vitest';
import { openWav } from '../../mp3/wav-read';
import { noise } from './test-project';
import {
	decodeFrames,
	encodeFrames,
	HEADER_BYTES,
	parseWavHeader,
	scaleFor,
	wavHeader,
	type WavInfo
} from './wav';

function file(planar: Float32Array, info: WavInfo) {
	const body = encodeFrames(planar, info, 0, info.frames);
	const out = new Uint8Array(HEADER_BYTES + body.length);
	out.set(wavHeader(info));
	out.set(body, HEADER_BYTES);
	return out;
}

describe('the studio’s WAV files', () => {
	it('are WAV files to another reader, with its samples over the scale', () => {
		const planar = noise(2 * 500, 3, 1.7);
		const info: WavInfo = { channels: 2, frames: 500, scale: scaleFor(planar) };
		const wav = openWav(file(planar, info));
		expect(wav).toMatchObject({ sampleRate: 48000, channelCount: 2, frames: 500 });
		const [left, right] = wav.read(0, 500);
		expect(left[7] * info.scale).toBeCloseTo(planar[7], 6);
		expect(right[499] * info.scale).toBeCloseTo(planar[999], 6);
	});

	it('hold a stretch of a mono sound within half a 24-bit step', () => {
		const planar = noise(1000, 5);
		const info: WavInfo = { channels: 1, frames: 1000, scale: 1 };
		const [out] = decodeFrames(encodeFrames(planar, info, 100, 200), info);
		const worst = out.reduce((n, x, i) => Math.max(n, Math.abs(x - planar[100 + i])), 0);
		expect(out).toHaveLength(200);
		expect(worst).toBeLessThanOrEqual(0.5001 / 8388607);
		expect(worst).toBeGreaterThan(0);
	});

	it('take samples that are no numbers for silence, in the scale too', () => {
		const planar = Float32Array.of(NaN, Infinity, -Infinity, 2, -1);
		const info: WavInfo = { channels: 1, frames: 5, scale: scaleFor(planar) };
		expect(info.scale).toBe(2);
		expect([...decodeFrames(encodeFrames(planar, info, 0, 5), info)[0]]).toEqual([
			0,
			0,
			0,
			2,
			expect.closeTo(-1, 6)
		]);
	});

	it('clip what is louder than any music', () => {
		const planar = Float32Array.of(1500, -1500, 1000, 500);
		const info: WavInfo = { channels: 1, frames: 4, scale: scaleFor(planar) };
		const out = decodeFrames(encodeFrames(planar, info, 0, 4), info)[0];
		expect([...out].map(Math.round)).toEqual([1000, -1000, 1000, 500]);
	});

	it('are refused when cut short, changed or somebody else’s', () => {
		const info: WavInfo = { channels: 2, frames: 10, scale: 1.25 };
		const whole = file(new Float32Array(20), info);
		expect(parseWavHeader(whole, whole.length)).toEqual(info);
		expect(parseWavHeader(whole, whole.length - 1)).toBeNull();
		expect(parseWavHeader(whole.subarray(0, 50), whole.length)).toBeNull();
		for (const at of [0, 8, 20, 24, 34, 36, 40, 52]) {
			const changed = whole.slice();
			changed[at] ^= 1;
			expect(parseWavHeader(changed, changed.length), `byte ${at}`).toBeNull();
		}
		for (const scale of [0, 0.5, -1, NaN, Infinity, 1e9]) {
			const loud = whole.slice();
			new DataView(loud.buffer).setFloat64(44, scale, true);
			expect(parseWavHeader(loud, loud.length), `scale ${scale}`).toBeNull();
		}
	});
});
