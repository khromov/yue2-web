// The stand-in splitter of ?mock: no download, no GPU. It tells stems apart by pitch and by place
// between the speakers, which sounds like a split to someone working on the editor and is one in
// the ways the editor depends on: same length, nothing moved, and the stems add up to the mix.

import { CancelledError } from '../../yue2/cancelled';
import type { StemKind } from '../model';
import type { Stem } from './separate';

const RATE = 48000;

/** One pole, run there and back so that it delays nothing. In place. */
function lowpass(x: Float32Array, hz: number): Float32Array {
	const a = 1 - Math.exp((-2 * Math.PI * hz) / RATE);
	let y = 0;
	for (let i = 0; i < x.length; i++) x[i] = y += a * (x[i] - y);
	y = 0;
	for (let i = x.length - 1; i >= 0; i--) x[i] = y += a * (x[i] - y);
	return x;
}

function band(x: Float32Array, low: number, high: number): Float32Array {
	const out = lowpass(x.slice(), high);
	const below = lowpass(x.slice(), low);
	for (let i = 0; i < out.length; i++) out[i] -= below[i];
	return out;
}

/** What it takes for each stem: `side` is what differs between the speakers, `mid` the rest. */
const BANDS: Partial<Record<StemKind, { of: 'mid' | 'side'; low: number; high: number }>> = {
	bass: { of: 'mid', low: 5, high: 160 },
	vocals: { of: 'mid', low: 300, high: 3000 },
	piano: { of: 'mid', low: 160, high: 300 },
	guitar: { of: 'side', low: 160, high: 3000 },
	drums: { of: 'mid', low: 5000, high: 24000 }
};

export async function splitByFilters(
	mix: Float32Array,
	kinds: StemKind[],
	onStem?: (done: number, total: number) => void,
	signal?: AbortSignal
): Promise<Stem[]> {
	const n = mix.length / 2;
	const other = mix.slice();
	const stems: Stem[] = [];
	for (const [done, kind] of kinds.entries()) {
		await new Promise((r) => setTimeout(r)); // it runs on the page: let it breathe
		if (signal?.aborted) throw new CancelledError();
		const take = BANDS[kind];
		if (take) {
			const sign = take.of === 'mid' ? 1 : -1;
			const part = new Float32Array(n);
			for (let i = 0; i < n; i++) part[i] = (mix[i] + sign * mix[n + i]) / 2;
			const heard = band(part, take.low, take.high);
			const audio = new Float32Array(2 * n);
			for (let i = 0; i < n; i++) {
				audio[i] = heard[i];
				audio[n + i] = sign * heard[i];
			}
			for (let i = 0; i < 2 * n; i++) other[i] -= audio[i];
			stems.push({ kind, audio });
		} else stems.push({ kind, audio: other });
		onStem?.(done + 1, kinds.length);
	}
	return stems;
}
