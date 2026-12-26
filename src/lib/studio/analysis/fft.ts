// The Fourier transform the listening tools share: radix-2, in place, with its tables made once a
// size. Fast enough for whole songs in a worker, and nothing to download.

export class FFT {
	readonly size: number;
	private readonly cos: Float64Array;
	private readonly sin: Float64Array;
	private readonly swap: Uint32Array;

	/** `size`: a power of two. */
	constructor(size: number) {
		if (size < 2 || (size & (size - 1)) !== 0) throw new Error(`Not a power of two: ${size}`);
		this.size = size;
		this.cos = new Float64Array(size / 2);
		this.sin = new Float64Array(size / 2);
		for (let i = 0; i < size / 2; i++) {
			this.cos[i] = Math.cos((2 * Math.PI * i) / size);
			this.sin[i] = Math.sin((2 * Math.PI * i) / size);
		}
		this.swap = new Uint32Array(size);
		const bits = Math.log2(size);
		for (let i = 0; i < size; i++) {
			let r = 0;
			for (let b = 0; b < bits; b++) if (i & (1 << b)) r |= 1 << (bits - 1 - b);
			this.swap[i] = r;
		}
	}

	/** Forward transform of re + i·im, in place. */
	transform(re: Float64Array, im: Float64Array): void {
		const { size, cos, sin, swap } = this;
		for (let i = 0; i < size; i++) {
			const j = swap[i];
			if (j > i) {
				const a = re[i];
				re[i] = re[j];
				re[j] = a;
				const b = im[i];
				im[i] = im[j];
				im[j] = b;
			}
		}
		for (let half = 1; half < size; half *= 2) {
			const step = size / (2 * half);
			for (let start = 0; start < size; start += 2 * half) {
				for (let k = 0, t = 0; k < half; k++, t += step) {
					const a = start + k;
					const b = a + half;
					const xr = re[b] * cos[t] + im[b] * sin[t];
					const xi = im[b] * cos[t] - re[b] * sin[t];
					re[b] = re[a] - xr;
					im[b] = im[a] - xi;
					re[a] += xr;
					im[a] += xi;
				}
			}
		}
	}
}

/** A periodic Hann window: its overlapped copies add up to a constant. */
export function hann(size: number): Float64Array {
	const w = new Float64Array(size);
	for (let i = 0; i < size; i++) w[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / size);
	return w;
}

export interface SpectrumOptions {
	/** Samples a window, a power of two. */
	size: number;
	/** Samples from one window to the next. */
	hop: number;
}

/** How many windows `eachSpectrum` visits. */
export function frameCount(samples: number, hop: number): number {
	return samples > 0 ? Math.floor((samples - 1) / hop) + 1 : 0;
}

/**
 * Calls `visit` with the magnitudes of bins 0..size/2 (bin k: k·rate/size Hz) of every window;
 * window i is centred on sample i·hop, with silence past the ends. A sine of amplitude 1 in the
 * middle of a bin has magnitude 1. The array is reused: copy what is kept.
 */
export function eachSpectrum(
	signal: Float32Array,
	{ size, hop }: SpectrumOptions,
	visit: (magnitudes: Float64Array, frame: number) => void
): void {
	const fft = new FFT(size);
	const window = hann(size);
	const scale = 4 / size; // half of the window's sum, and both signs of the frequency
	const half = size / 2;
	const frames = frameCount(signal.length, hop);
	const re = new Float64Array(size);
	const im = new Float64Array(size);
	const mags = [new Float64Array(half + 1), new Float64Array(half + 1)];
	const load = (into: Float64Array, frame: number) => {
		const from = frame * hop - half;
		for (let i = 0; i < size; i++) into[i] = (signal[from + i] ?? 0) * window[i];
	};
	// Two real windows go through one complex transform, as its real and imaginary parts
	for (let f = 0; f < frames; f += 2) {
		load(re, f);
		if (f + 1 < frames) load(im, f + 1);
		else im.fill(0);
		fft.transform(re, im);
		for (let k = 0; k <= half; k++) {
			const m = (size - k) & (size - 1);
			const ar = re[k] + re[m];
			const ai = im[k] - im[m];
			const br = im[k] + im[m];
			const bi = re[m] - re[k];
			mags[0][k] = Math.sqrt(ar * ar + ai * ai) * 0.5 * scale;
			mags[1][k] = Math.sqrt(br * br + bi * bi) * 0.5 * scale;
		}
		visit(mags[0], f);
		if (f + 1 < frames) visit(mags[1], f + 1);
	}
}
