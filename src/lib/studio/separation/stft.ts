// A stereo window of sound to spectra over time and back, framed as the splitters' networks were
// trained with it. Both channels go through one complex transform: left as its real part, right
// as its imaginary one.

import { Fft } from './fft';

export interface StftSpec {
	nfft: number;
	hop: number;
	/** Bins the network sees, from 0 up; any above them are taken as 0 on the way back. */
	bins: number;
	frames: number;
	/** The sample frame 0 is centred on. */
	first: number;
	/** What a spectrum is multiplied by (1, or 1 / √nfft for a normalised transform). */
	scale: number;
	/** Frames of silence the way back reckons with before the first and after the last. */
	silentFrames: number;
}

export class Stft {
	private readonly fft: Fft;
	private readonly window: Float64Array;
	private readonly re: Float64Array;
	private readonly im: Float64Array;
	/** 1 / the sum of the squared windows over each sample. */
	private readonly level: Float32Array;

	/** `samples`: length of every window of sound it will see. */
	constructor(
		readonly spec: StftSpec,
		readonly samples: number
	) {
		const { nfft, hop, frames, first, silentFrames } = spec;
		this.fft = new Fft(nfft);
		this.window = Float64Array.from(
			{ length: nfft },
			(_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / nfft)
		);
		this.re = new Float64Array(nfft);
		this.im = new Float64Array(nfft);
		const sum = new Float64Array(samples);
		for (let t = -silentFrames; t < frames + silentFrames; t++) {
			const at = first + t * hop - nfft / 2;
			const to = Math.min(nfft, samples - at);
			for (let i = Math.max(0, -at); i < to; i++) sum[at + i] += this.window[i] ** 2;
		}
		this.level = Float32Array.from(sum, (s) => (s > 1e-8 ? 1 / s : 0));
	}

	/** Numbers in the real (or imaginary) part of one stereo sound's spectra. */
	get size(): number {
		return 2 * this.spec.bins * this.spec.frames;
	}

	/** Into `outRe` and `outIm`, laid out [channel][bin][frame]. The sound is mirrored at its ends. */
	forward(left: Float32Array, right: Float32Array, outRe: Float32Array, outIm: Float32Array): void {
		const { nfft, hop, bins, frames, first, scale } = this.spec;
		const { re, im, window, samples } = this;
		const last = 2 * (samples - 1);
		const half = scale / 2;
		const channel = bins * frames;
		for (let t = 0; t < frames; t++) {
			const at = first + t * hop - nfft / 2;
			for (let i = 0; i < nfft; i++) {
				let s = at + i;
				if (s < 0) s = -s;
				else if (s >= samples) s = last - s;
				re[i] = left[s] * window[i];
				im[i] = right[s] * window[i];
			}
			this.fft.forward(re, im);
			for (let k = 0, o = t; k < bins; k++, o += frames) {
				const m = k === 0 ? 0 : nfft - k;
				outRe[o] = (re[k] + re[m]) * half;
				outIm[o] = (im[k] - im[m]) * half;
				outRe[o + channel] = (im[k] + im[m]) * half;
				outIm[o + channel] = (re[m] - re[k]) * half;
			}
		}
	}

	/** The way back, from the spectra at `from` in `inRe` and `inIm`, into `left` and `right`. */
	inverse(
		inRe: Float32Array,
		inIm: Float32Array,
		from: number,
		left: Float32Array,
		right: Float32Array
	): void {
		const { nfft, hop, bins, frames, first, scale } = this.spec;
		const { re, im, window, samples, level } = this;
		const channel = bins * frames;
		const top = nfft / 2;
		left.fill(0);
		right.fill(0);
		for (let t = 0; t < frames; t++) {
			re.fill(0);
			im.fill(0);
			for (let k = 0, o = from + t; k < bins; k++, o += frames) {
				const lr = inRe[o];
				const rr = inRe[o + channel];
				if (k === 0 || k === top) {
					// the spectrum of a real sound has no imaginary part here
					re[k] = lr;
					im[k] = rr;
					continue;
				}
				const li = inIm[o];
				const ri = inIm[o + channel];
				re[k] = lr - ri;
				im[k] = li + rr;
				re[nfft - k] = lr + ri;
				im[nfft - k] = rr - li;
			}
			this.fft.inverse(re, im);
			const at = first + t * hop - nfft / 2;
			const to = Math.min(nfft, samples - at);
			for (let i = Math.max(0, -at); i < to; i++) {
				left[at + i] += re[i] * window[i];
				right[at + i] += im[i] * window[i];
			}
		}
		for (let i = 0; i < samples; i++) {
			const f = level[i] / scale;
			left[i] *= f;
			right[i] *= f;
		}
	}
}
