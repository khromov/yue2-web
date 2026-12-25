import { describe, expect, it } from 'vitest';
import { CancelledError } from '../../yue2/cancelled';
import { SPLITTERS, SPLITTER_IDS, type SplitterId } from './catalog';
import { createSplitter, type SplitProgress } from './splitter';

const RATE = 48000;
const tone = (hz: number) => (i: number) => Math.sin((2 * Math.PI * hz * i) / RATE);
const energy = (x: Float32Array) => x.reduce((a, v) => a + v * v, 0);

function stereo(n: number, left: (i: number) => number, right = left): Float32Array {
	return Float32Array.from({ length: 2 * n }, (_, i) => (i < n ? left(i) : right(i - n)));
}

describe('the stand-in splitter', () => {
	it.each(SPLITTER_IDS)('has the stems of %s, which add up to the mix', async (model) => {
		const n = 9001;
		const mix = stereo(
			n,
			(i) => tone(90)(i) * 0.4 + tone(900)(i) * 0.3 + tone(9000)(i) * 0.2,
			tone(700)
		);
		const kept = mix.slice();
		const seen: SplitProgress[] = [];
		const { stems } = await createSplitter({ mock: true }).split({
			audio: mix,
			model,
			onProgress: (p) => seen.push(p)
		});
		expect(mix).toEqual(kept);
		expect(stems.map((s) => s.kind)).toEqual(SPLITTERS[model].stems);
		const sum = new Float32Array(2 * n);
		for (const { audio } of stems) {
			expect(audio).toHaveLength(2 * n);
			expect(energy(audio)).toBeGreaterThan(0);
			audio.forEach((x, i) => (sum[i] += x));
		}
		expect(sum.reduce((m, x, i) => Math.max(m, Math.abs(x - mix[i])), 0)).toBeLessThan(1e-6);
		const total = stems.length;
		expect(seen[total - 1]).toEqual({ stage: 'split', done: total, total });
	});

	it.each([
		['bass', 60],
		['vocals', 900],
		['drums', 12000]
	])('puts most of the sound into %s at %i Hz', async (kind, hz) => {
		const mix = stereo(RATE, tone(hz));
		const { stems } = await createSplitter({ mock: true }).split({ audio: mix, model: 'htdemucs' });
		const loudest = stems.reduce((a, b) => (energy(b.audio) > energy(a.audio) ? b : a));
		expect(loudest.kind).toBe(kind);
	});

	it('moves nothing', async () => {
		const mix = stereo(4000, (i) => (i === 1234 ? 1 : 0));
		const { stems } = await createSplitter({ mock: true }).split({ audio: mix, model: 'htdemucs' });
		for (const { audio } of stems.filter((s) => s.kind !== 'other')) {
			const left = audio.subarray(0, 4000);
			expect(left.indexOf(Math.max(...left))).toBe(1234);
			// and spreads as far ahead as behind
			expect(left[1230]).toBeCloseTo(left[1238], 4);
			expect(left[1233]).toBeCloseTo(left[1235], 4);
		}
	});

	it('stops when told to', async () => {
		const stop = new AbortController();
		const work = createSplitter({ mock: true }).split({
			audio: stereo(4000, tone(100)),
			model: 'bs-roformer-sw',
			signal: stop.signal,
			onProgress: ({ done }) => done === 2 && stop.abort()
		});
		await expect(work).rejects.toBeInstanceOf(CancelledError);
	});

	it('runs one split at a time, in order, and is released after them', async () => {
		const splitter = createSplitter({ mock: true });
		const audio = stereo(4000, tone(100));
		const seen: string[] = [];
		const split = (name: string, model: SplitterId) =>
			splitter
				.split({ audio, model, onProgress: ({ done }) => seen.push(name + done) })
				.then(() => seen.push(`${name} done`));
		await Promise.all([
			split('a', 'htdemucs'),
			split('b', 'htdemucs'),
			splitter.release().then(() => seen.push('released'))
		]);
		const each = (name: string) => [...[1, 2, 3, 4].map((n) => name + n), `${name} done`];
		expect(seen).toEqual([...each('a'), ...each('b'), 'released']);
	});

	it('gives nothing after a cancel, however late, and goes on with the next', async () => {
		const splitter = createSplitter({ mock: true });
		const audio = stereo(4000, tone(100));
		const stop = new AbortController();
		const work = splitter.split({
			audio,
			model: 'htdemucs',
			signal: stop.signal,
			onProgress: ({ done, total }) => done === total && stop.abort()
		});
		const next = splitter.split({ audio, model: 'htdemucs' });
		await expect(work).rejects.toBeInstanceOf(CancelledError);
		expect((await next).stems).toHaveLength(4);
	});
});
