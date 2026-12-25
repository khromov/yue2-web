// A sound read a hair faster or slower than it was made, its pitch moving along: for rates so near
// to 1 that nobody hears that. A windowed sinc, flat to 22 kHz at 48000 samples a second.

/** Samples each side of the place that is read. */
const REACH = 32;
const TAPS = 2 * REACH;
/** Places between two samples with a filter of their own; what lies between is interpolated. */
const PHASES = 512;
/** Of the Kaiser window: errors stay 90 dB down. */
const BETA = 9;

/** Out of a table made once: PHASES + 1 filters of TAPS each. */
let filters: Float32Array | null = null;

/** The modified Bessel function of order 0. */
function bessel(x: number): number {
	let sum = 1;
	let term = 1;
	for (let k = 1; term > 1e-12 * sum; k++) {
		term *= (x / (2 * k)) ** 2;
		sum += term;
	}
	return sum;
}

function makeFilters(): Float32Array {
	const out = new Float32Array((PHASES + 1) * TAPS);
	for (let p = 0; p <= PHASES; p++) {
		const row = new Float64Array(TAPS);
		for (let j = 0; j < TAPS; j++) {
			const x = j - (REACH - 1) - p / PHASES;
			const sinc = x === 0 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x);
			row[j] = sinc * bessel(BETA * Math.sqrt(Math.max(0, 1 - (x / REACH) ** 2)));
		}
		const sum = row.reduce((a, b) => a + b, 0);
		for (let j = 0; j < TAPS; j++) out[p * TAPS + j] = row[j] / sum;
	}
	return out;
}

/**
 * Fills [from, to) of `out`, an array a channel: sample n is what the channels have at
 * `start + n * rate`, silence outside them.
 */
export function varispeed(
	channels: readonly Float32Array[],
	start: number,
	rate: number,
	out: readonly Float32Array[],
	from: number,
	to: number
): void {
	const table = (filters ??= makeFilters());
	const taps = new Float64Array(TAPS);
	for (let n = from; n < to; n++) {
		const at = start + n * rate;
		const whole = Math.floor(at);
		const phase = (at - whole) * PHASES;
		const row = Math.floor(phase) * TAPS;
		const between = phase - Math.floor(phase);
		for (let j = 0; j < TAPS; j++)
			taps[j] = table[row + j] + between * (table[row + TAPS + j] - table[row + j]);
		const first = whole - (REACH - 1);
		for (let c = 0; c < channels.length; c++) {
			const x = channels[c];
			let y = 0;
			const end = Math.min(TAPS, x.length - first);
			for (let j = Math.max(0, -first); j < end; j++) y += taps[j] * x[first + j];
			out[c][n] = y;
		}
	}
}
