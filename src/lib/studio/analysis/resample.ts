// Down to one channel and to the rate a listening tool works at. A windowed-sinc filter: what
// would fold back is 70 dB down. For listening only; what is kept is resampled elsewhere.

/** A sound as the tools take it: one array a channel, all of one length. */
export interface Sound {
	channels: readonly Float32Array[];
	sampleRate: number;
}

/** The channels averaged; the array itself when there is one. */
export function mono(channels: readonly Float32Array[]): Float32Array {
	if (channels.length === 1) return channels[0];
	const out = new Float32Array(channels[0]?.length ?? 0);
	for (const c of channels) for (let i = 0; i < out.length; i++) out[i] += c[i] / channels.length;
	return out;
}

/** Zero crossings of the sinc each side of its middle. */
const REACH = 16;

function gcd(a: number, b: number): number {
	return b === 0 ? a : gcd(b, a % b);
}

/** Sample i of the result is the sound at i / `to` seconds: no delay. */
export function resample(signal: Float32Array, from: number, to: number): Float32Array {
	if (from === to) return signal;
	const g = gcd(Math.round(from), Math.round(to));
	const up = Math.round(to) / g;
	const down = Math.round(from) / g;
	// Cut off a little under the lower rate's half, the filter's slope being about 1/REACH wide
	const cutoff = Math.min(1, to / from) * (1 - 1.5 / REACH);
	const reach = Math.ceil(REACH / cutoff);
	const taps = 2 * reach + 1;
	// One filter for each place a wanted sample can have between two given ones
	const filters = new Float32Array(up * taps);
	for (let p = 0; p < up; p++) {
		let sum = 0;
		for (let j = 0; j < taps; j++) {
			const x = j - reach - p / up;
			const w = Math.abs(x) <= reach ? 0.5 + 0.5 * Math.cos((Math.PI * x) / reach) : 0;
			const s = x === 0 ? 1 : Math.sin(Math.PI * cutoff * x) / (Math.PI * cutoff * x);
			filters[p * taps + j] = s * w;
			sum += filters[p * taps + j];
		}
		for (let j = 0; j < taps; j++) filters[p * taps + j] /= sum;
	}
	const n = Math.max(0, Math.ceil((signal.length * up) / down));
	const out = new Float32Array(n);
	for (let i = 0; i < n; i++) {
		const at = i * down;
		const base = Math.floor(at / up) - reach;
		const row = (at % up) * taps;
		let y = 0;
		const lo = Math.max(0, -base);
		const hi = Math.min(taps, signal.length - base);
		for (let j = lo; j < hi; j++) y += signal[base + j] * filters[row + j];
		out[i] = y;
	}
	return out;
}

/** One channel at `rate`: what every tool here starts with. */
export function monoAt(sound: Sound, rate: number): Float32Array {
	return resample(mono(sound.channels), sound.sampleRate, rate);
}
