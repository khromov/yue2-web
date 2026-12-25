import { describe, expect, it } from 'vitest';
import { SPLITTERS } from './catalog';
import { Stft, type StftSpec } from './stft';

function noise(n: number, seed: number): Float32Array {
	let s = seed;
	return Float32Array.from({ length: n }, () => {
		s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
		return s / 2 ** 31 - 1;
	});
}

/** One bin of one frame, by the definition, with the sound mirrored at its ends. */
function bin(x: Float32Array, { nfft, hop, first, scale }: StftSpec, k: number, t: number) {
	let re = 0;
	let im = 0;
	for (let i = 0; i < nfft; i++) {
		let s = first + t * hop - nfft / 2 + i;
		if (s < 0) s = -s;
		if (s >= x.length) s = 2 * (x.length - 1) - s;
		const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / nfft);
		const a = (-2 * Math.PI * k * i) / nfft;
		re += x[s] * w * Math.cos(a) * scale;
		im += x[s] * w * Math.sin(a) * scale;
	}
	return [re, im];
}

const CASES: [string, StftSpec, number][] = [
	[
		'every bin, frames centred from the first sample',
		{ nfft: 64, hop: 16, bins: 33, frames: 21, first: 0, scale: 1, silentFrames: 0 },
		320
	],
	[
		'no top bin, frames set in by half a hop',
		{ nfft: 64, hop: 16, bins: 32, frames: 20, first: 8, scale: 1 / 8, silentFrames: 2 },
		319
	]
];

describe('Stft', () => {
	it.each(CASES)('takes the spectra of both channels (%s)', (_, spec, n) => {
		const stft = new Stft(spec, n);
		const [left, right] = [noise(n, 1), noise(n, 2)];
		const re = new Float32Array(stft.size);
		const im = new Float32Array(stft.size);
		stft.forward(left, right, re, im);
		let off = 0;
		for (let c = 0; c < 2; c++) {
			for (const t of [0, 1, 9, spec.frames - 1]) {
				for (let k = 0; k < spec.bins; k++) {
					const [a, b] = bin(c ? right : left, spec, k, t);
					const at = (c * spec.bins + k) * spec.frames + t;
					off = Math.max(off, Math.abs(re[at] - a), Math.abs(im[at] - b));
				}
			}
		}
		expect(off).toBeLessThan(1e-5);
	});

	it.each(CASES)('gives the sound back (%s)', (_, spec, n) => {
		const stft = new Stft(spec, n);
		// nothing near the top bin, which one of them drops
		const tone = (f: number) => Float32Array.from({ length: n }, (_, i) => Math.sin(f * i));
		const [left, right] = [tone(0.31), tone(0.77)];
		const re = new Float32Array(3 * stft.size);
		const im = new Float32Array(3 * stft.size);
		const at = 2 * stft.size;
		stft.forward(left, right, re.subarray(at), im.subarray(at));
		const l = new Float32Array(n).fill(7);
		const r = new Float32Array(n).fill(7);
		stft.inverse(re, im, at, l, r);
		// where silent frames are reckoned with, the ends fade
		const edge = spec.silentFrames * spec.hop;
		let off = 0;
		for (let i = edge; i < n - edge; i++) {
			off = Math.max(off, Math.abs(l[i] - left[i]), Math.abs(r[i] - right[i]));
		}
		// the mirrored ends reach a little into the bin that is dropped
		expect(off).toBeLessThan(2e-3);
	});

	it.each(Object.values(SPLITTERS))('covers the whole window of $label', ({ net }) => {
		const { hop, frames, first, nfft } = net.stft;
		const lastCentre = first + (frames - 1) * hop;
		expect(first - nfft / 2).toBeLessThanOrEqual(0);
		expect(lastCentre + nfft / 2).toBeGreaterThanOrEqual(net.segment);
		// one more frame would lie beyond the end
		expect(lastCentre + hop).toBeGreaterThan(net.segment);
	});
});
