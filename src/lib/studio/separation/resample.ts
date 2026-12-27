// 48 kHz to the networks' 44.1 kHz and back: a windowed-sinc filter, one set of weights for each of
// the positions an output sample can have between two input samples (147 or 160 of them). Its delay
// is taken out, so sample 0 stays at time 0 and nothing moves.

export interface ResampleFilter {
	/** `up` output samples for every `down` input samples. */
	up: number;
	down: number;
	/** Input samples it reads on each side of an output sample. */
	half: number;
	/** up × (2 half) weights. */
	weights: Float32Array;
}

/** Modified Bessel function of the first kind, order 0 (the Kaiser window's). */
function bessel0(x: number): number {
	let sum = 1;
	let term = 1;
	for (let k = 1; term > sum * 1e-17; k++) {
		term *= (x / (2 * k)) ** 2;
		sum += term;
	}
	return sum;
}

/**
 * `cutoff`: where it is 6 dB down, in cycles per input sample; `beta`: the Kaiser window's (9 keeps
 * what must go 90 dB down).
 */
export function designFilter(
	up: number,
	down: number,
	half: number,
	cutoff: number,
	beta = 9
): ResampleFilter {
	const weights = new Float32Array(up * 2 * half);
	const row = new Float64Array(2 * half);
	const edge = bessel0(beta);
	for (let phase = 0; phase < up; phase++) {
		let sum = 0;
		for (let i = 0; i < 2 * half; i++) {
			const t = i - half + 1 - phase / up;
			const x = 2 * Math.PI * cutoff * t;
			const sinc = x === 0 ? 1 : Math.sin(x) / x;
			const w = Math.abs(t) >= half ? 0 : bessel0(beta * Math.sqrt(1 - (t / half) ** 2)) / edge;
			row[i] = sinc * w;
			sum += row[i];
		}
		for (let i = 0; i < 2 * half; i++) weights[phase * 2 * half + i] = row[i] / sum;
	}
	return { up, down, half, weights };
}

let toNet: ResampleFilter | null = null;
let fromNet: ResampleFilter | null = null;

/** 48 kHz to 44.1 kHz: flat up to 20 kHz, nothing left at 22.05 kHz, where it would fold back. */
export function filterToNet(): ResampleFilter {
	return (toNet ??= designFilter(147, 160, 64, 21000 / 48000));
}

/** 44.1 kHz to 48 kHz: flat up to 20 kHz; its mirror images start at 24.1 kHz. */
export function filterFromNet(): ResampleFilter {
	return (fromNet ??= designFilter(160, 147, 32, 22050 / 44100));
}

export function resampledLength(f: ResampleFilter, length: number): number {
	return Math.ceil((length * f.up) / f.down);
}

/** A stretch of a stereo sound: `left[0]` is its sample number `start`. */
export interface Stretch {
	start: number;
	left: Float32Array;
	right: Float32Array;
}

/**
 * Fills `out` (from its index `at` on, `count` samples) with output samples number `out.start + at`
 * and on. What `input` does not hold counts as silence.
 */
export function resampleInto(
	f: ResampleFilter,
	input: Stretch,
	out: Stretch,
	at = 0,
	count = out.left.length - at
): void {
	const { up, down, half, weights } = f;
	const taps = 2 * half;
	const { left, right } = input;
	const have = left.length;
	const position = (out.start + at) * down;
	let whole = Math.floor(position / up);
	let phase = position - whole * up;
	for (let m = at; m < at + count; m++) {
		const first = whole - half + 1 - input.start;
		const from = Math.max(0, -first);
		const to = Math.min(taps, have - first);
		const w = phase * taps;
		let l = 0;
		let r = 0;
		for (let i = from; i < to; i++) {
			const h = weights[w + i];
			l += h * left[first + i];
			r += h * right[first + i];
		}
		out.left[m] = l;
		out.right[m] = r;
		phase += down;
		while (phase >= up) {
			phase -= up;
			whole++;
		}
	}
}

/** Resamples a sound that comes in pieces, into arrays that hold the whole result. */
export class StreamResampler {
	/** The input not used up yet, with what the filter still needs of the past. */
	private held: Stretch = { start: 0, left: new Float32Array(0), right: new Float32Array(0) };
	private written = 0;

	constructor(
		private readonly filter: ResampleFilter,
		private readonly out: Stretch
	) {}

	push(left: Float32Array, right: Float32Array): void {
		const { up, down, half } = this.filter;
		const keep = this.held.left.length;
		const joined: Stretch = {
			start: this.held.start,
			left: new Float32Array(keep + left.length),
			right: new Float32Array(keep + left.length)
		};
		joined.left.set(this.held.left);
		joined.left.set(left, keep);
		joined.right.set(this.held.right);
		joined.right.set(right, keep);
		// output m reads up to input floor(m down / up) + half
		const end = joined.start + joined.left.length;
		const ready = Math.max(0, Math.ceil(((end - half) * up) / down));
		this.write(joined, ready);
		const next = Math.floor((this.written * down) / up) - half + 1;
		const drop = Math.min(joined.left.length, Math.max(0, next - joined.start));
		this.held = {
			start: joined.start + drop,
			left: joined.left.slice(drop),
			right: joined.right.slice(drop)
		};
	}

	/** The input has ended: silence follows. */
	finish(): void {
		this.write(this.held, this.out.left.length);
	}

	private write(input: Stretch, until: number): void {
		const count = Math.min(until, this.out.left.length) - this.written;
		if (count <= 0) return;
		resampleInto(this.filter, input, this.out, this.written, count);
		this.written += count;
	}
}
