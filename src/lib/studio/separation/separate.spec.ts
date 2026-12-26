import { describe, expect, it } from 'vitest';
import type { NetSpec } from './catalog';
import { separate, type NetInput, type NetOutput, type Stem, type StemNet } from './separate';

const SEGMENT = 640;
const SPECTRAL: NetSpec = {
	order: ['drums', 'other', 'vocals'],
	segment: SEGMENT,
	stft: { nfft: 64, hop: 16, bins: 33, frames: 41, first: 0, scale: 1, silentFrames: 0 },
	waveform: false
};
/** HTDemucs' framing, smaller. */
const WAVEFORM: NetSpec = {
	...SPECTRAL,
	stft: { nfft: 64, hop: 16, bins: 32, frames: 40, first: 8, scale: 1 / 8, silentFrames: 2 },
	waveform: true
};

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * A network that gives each stem a fixed share of what it hears: through its spectra, or through
 * its waveform branch. Like the real one it reads its input a while after it was called.
 */
class Shares implements StemNet {
	heard: NetInput[] = [];
	constructor(
		private readonly shares: number[],
		private readonly by: 'spectra' | 'wave' = 'spectra'
	) {}
	async run(input: NetInput): Promise<NetOutput> {
		await pause(3);
		this.heard.push({ re: input.re.slice(), im: input.im.slice(), audio: input.audio.slice() });
		const spread = (x: Float32Array, on: boolean) => {
			const out = new Float32Array(x.length * this.shares.length);
			if (on)
				this.shares.forEach((f, s) =>
					out.set(
						x.map((v) => v * f),
						s * x.length
					)
				);
			return out;
		};
		const spectra = this.by === 'spectra';
		return {
			re: spread(input.re, spectra),
			im: spread(input.im, spectra),
			wave: spread(input.audio, !spectra)
		};
	}
}

/** Low enough to come through 44.1 kHz whole; the channels differ. */
function music(n: number, level = 0.5): Float32Array {
	return Float32Array.from({ length: 2 * n }, (_, i) => {
		const [t, c] = i < n ? [i, 1] : [i - n, 0.6];
		return level * c * (Math.sin(0.05 * t) + Math.sin(0.31 * t + c)) * 0.5;
	});
}

const find = (stems: Stem[], kind: string) => stems.find((s) => s.kind === kind)!.audio;

function furthest(a: Float32Array, b: ArrayLike<number>, edge = 0): number {
	const n = a.length / 2;
	let off = 0;
	for (let c = 0; c < 2; c++) {
		for (let i = edge; i < n - edge; i++) {
			off = Math.max(off, Math.abs(a[c * n + i] - b[c * n + i]));
		}
	}
	return off;
}

describe('separate', () => {
	// shorter than a window, about one, and several
	it.each([1, 101, 640, 700, 701, 1777, 5000])('splits %i samples', async (n) => {
		const mix = music(n);
		const seen: [number, number][] = [];
		const { stems, ownOther } = await separate(
			new Shares([0.25, 0.1, 0.5]),
			SPECTRAL,
			mix.slice(),
			{ onWindow: (done, total) => seen.push([done, total]) }
		);
		expect(stems.map((s) => s.kind)).toEqual(['drums', 'vocals', 'other']);
		expect(stems.every((s) => s.audio.length === 2 * n)).toBe(true);
		const sum = new Float32Array(2 * n);
		for (const { audio } of stems) audio.forEach((x, i) => (sum[i] += x));
		expect(furthest(sum, mix)).toBeLessThan(3e-7);
		// away from the ends, where a sound that sets in at once has no place at 44.1 kHz
		const edge = 80;
		expect(
			furthest(
				find(stems, 'vocals'),
				mix.map((x) => x * 0.5),
				edge
			)
		).toBeLessThan(1e-3);
		expect(
			furthest(
				find(stems, 'drums'),
				mix.map((x) => x * 0.25),
				edge
			)
		).toBeLessThan(1e-3);
		// what no stem got is in `other`: not the tenth the network put there
		expect(
			furthest(
				find(stems, 'other'),
				mix.map((x) => x * 0.25),
				edge
			)
		).toBeLessThan(1e-3);
		expect(ownOther).toBeNull();
		const total = Math.max(1, Math.ceil(((n * 147) / 160 - SEGMENT) / (SEGMENT * 0.75)) + 1);
		expect(seen).toEqual(Array.from({ length: total + 1 }, (_, i) => [i, total]));
	});

	it.each([
		['spectra', SPECTRAL],
		['spectra', WAVEFORM],
		['wave', WAVEFORM]
	] as const)('moves nothing: a click stays on its sample (%s)', async (by, spec) => {
		const n = 3000;
		// in one window alone, where two overlap, and close to the ends
		for (const at of [100, 700, 1501, 2222, 2900]) {
			const mix = new Float32Array(2 * n);
			mix[at] = 0.8;
			mix[n + at] = -0.4;
			const { stems } = await separate(new Shares([0, 0, 1], by), spec, mix);
			const vocals = find(stems, 'vocals');
			const left = vocals.subarray(0, n);
			const right = vocals.subarray(n);
			expect(left.indexOf(Math.max(...left))).toBe(at);
			expect(right.indexOf(Math.min(...right))).toBe(at);
			expect(left[at]).toBeGreaterThan(0.6);
			// as much before it as after it
			expect(left[at - 1]).toBeCloseTo(left[at + 1], 2);
		}
	});

	it('levels the sound for a network with a waveform branch, and undoes it', async () => {
		const mix = music(3000, 0.02).map((x) => x + 0.3);
		const net = new Shares([0, 0, 0.5], 'wave');
		const { stems } = await separate(net, WAVEFORM, mix.slice());
		const { audio } = net.heard[1];
		const mono = Array.from({ length: SEGMENT }, (_, i) => (audio[i] + audio[SEGMENT + i]) / 2);
		const mean = mono.reduce((a, b) => a + b) / SEGMENT;
		const deviation = Math.sqrt(mono.reduce((a, b) => a + (b - mean) ** 2, 0) / SEGMENT);
		expect(Math.abs(mean)).toBeLessThan(0.2);
		expect(deviation).toBeGreaterThan(0.8);
		expect(deviation).toBeLessThan(1.2);
		// the constant is nobody's part: it stays in `other`
		const want = mix.map((x) => (x - 0.3) / 2);
		expect(furthest(find(stems, 'vocals'), want, 80)).toBeLessThan(1e-3);
	});

	it('shows a network without one nothing beyond full scale', async () => {
		const mix = music(3000, 4);
		const net = new Shares([0, 0, 0.5]);
		const { stems } = await separate(net, SPECTRAL, mix.slice());
		const peak = net.heard.reduce(
			(m, { audio }) => audio.reduce((a, x) => Math.max(a, Math.abs(x)), m),
			0
		);
		expect(peak).toBeGreaterThan(0.9);
		expect(peak).toBeLessThan(1.02);
		expect(
			furthest(
				find(stems, 'vocals'),
				mix.map((x) => x / 2),
				80
			)
		).toBeLessThan(8e-3);
	});

	it('leaves the network alone where nothing sounds', async () => {
		const n = 6000;
		const mix = music(n);
		for (let i = 0; i < 2 * n; i++) if (i % n < 3000) mix[i] = 0;
		const net = new Shares([0, 0, 1]);
		const { stems } = await separate(net, SPECTRAL, mix.slice());
		expect(net.heard.length).toBeGreaterThan(3);
		expect(net.heard.length).toBeLessThan(9);
		expect(
			find(stems, 'vocals')
				.subarray(0, 2000)
				.every((x) => x === 0)
		).toBe(true);
		expect(
			furthest(find(stems, 'vocals').subarray(3100, 5900), mix.subarray(3100, 5900))
		).toBeLessThan(2e-3);

		const silent = new Shares([1, 1, 1]);
		const nothing = await separate(silent, WAVEFORM, new Float32Array(4000));
		expect(silent.heard).toHaveLength(0);
		expect(nothing.stems.every((s) => s.audio.every((x) => x === 0))).toBe(true);
		const none = await separate(silent, WAVEFORM, new Float32Array(0));
		expect(none.stems.map((s) => s.audio.length)).toEqual([0, 0, 0]);
	});

	it('gives the network’s own `other` when asked', async () => {
		const mix = music(3000);
		const net = new Shares([0.25, 0.1, 0.5]);
		const { ownOther } = await separate(net, SPECTRAL, mix.slice(), { ownOther: true });
		expect(
			furthest(
				ownOther!,
				mix.map((x) => x * 0.1),
				80
			)
		).toBeLessThan(1e-3);
	});

	it('refuses numbers that are none', async () => {
		const net = new Shares([0.25, 0.1, NaN]);
		await expect(separate(net, SPECTRAL, music(3000))).rejects.toThrow(/broken numbers for vocals/);
	});

	it('passes on what goes wrong in the network', async () => {
		let runs = 0;
		const net: StemNet = {
			run: async (input) => {
				if (++runs === 3) throw new Error('device lost');
				return new Shares([0, 0, 1]).run(input);
			}
		};
		await expect(separate(net, SPECTRAL, music(5000))).rejects.toThrow('device lost');
	});
});
