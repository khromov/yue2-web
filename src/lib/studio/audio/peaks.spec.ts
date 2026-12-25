import { describe, expect, it } from 'vitest';
import { FINEST, outline, PeakBuilder, peakColumns, readPeaks } from './peaks';
import { memorySource } from './sound';
import { noise } from './test-project';

const extremes = (channels: Float32Array[], from: number, to: number) => {
	const all = channels.flatMap((ch) => [...ch.slice(from, to)]);
	return [Math.min(...all), Math.max(...all)];
};

describe('peaks', () => {
	const sound = noise(4, 3, 2);
	const frames = sound[0].length;
	const build = (...cuts: number[]) => {
		const b = new PeakBuilder();
		[0, ...cuts].forEach((at, i) => {
			b.add(sound.map((ch) => ch.slice(at, cuts[i] ?? frames)));
		});
		return b.peaks();
	};

	it('has the lowest and highest sample of every stretch, whatever pieces it came in', () => {
		const p = build(1, 255, 256, 9999, 100_000);
		expect(p).toEqual(build());
		expect(p.frames).toBe(frames);
		for (const b of [0, 17, Math.ceil(frames / FINEST) - 1])
			expect([p.levels[0][2 * b], p.levels[0][2 * b + 1]]).toEqual(
				extremes(sound, b * FINEST, (b + 1) * FINEST)
			);
	});

	it('draws the same outline from any level', () => {
		const p = build();
		expect(p.levels.length).toBeGreaterThan(2);
		const columns = 32;
		const whole = peakColumns(p, 0, frames, columns);
		for (const c of [0, 9, 31]) {
			const [low, high] = extremes(sound, (c * frames) / columns, ((c + 1) * frames) / columns);
			expect(whole[2 * c]).toBeCloseTo(low, 1);
			expect(whole[2 * c + 1]).toBeCloseTo(high, 1);
		}
	});

	it('shows nothing beside the sound, and a lone peak wherever it is', () => {
		const ch = new Float32Array(480_000);
		ch[300_001] = 0.9;
		ch[300_002] = -0.7;
		const b = new PeakBuilder();
		b.add([ch]);
		const p = b.peaks();
		for (const columns of [10, 333, 1200, 1875]) {
			const view = peakColumns(p, -480_000, 960_000, columns * 3);
			expect(Math.max(...view)).toBeCloseTo(0.9, 6);
			expect(Math.min(...view)).toBeCloseTo(-0.7, 6);
			const at = view.findIndex((v) => v > 0) >> 1;
			const width = 480_000 / columns;
			expect(Math.abs((at + 0.5) * width - 480_000 - 300_001)).toBeLessThan(width + 1024);
			expect(view.slice(0, 2 * columns).every((v) => v === 0)).toBe(true);
		}
		// closer than the finest stretch it is as wide as that: it ends at 300032
		const near = peakColumns(p, 300_000, 300_100, 50);
		expect(near.filter((v) => v > 0)).toHaveLength(16);
	});

	it('reads a sound through in pieces', async () => {
		const long = noise(25, 4);
		const seen: number[] = [];
		const read = memorySource(new Map([['a', long]]));
		const p = await readPeaks(read, 'a', long[0].length, { onProgress: (f) => seen.push(f) });
		const b = new PeakBuilder();
		b.add(long);
		expect(p).toEqual(b.peaks());
		expect(seen).toEqual([0.4, 0.8, 1]);
		const stop = AbortSignal.abort();
		await expect(readPeaks(read, 'a', 100, { signal: stop })).rejects.toThrow('Cancelled');
	});

	it('outlines the samples themselves when there are few', () => {
		const [x] = noise(0.01, 5);
		const o = outline([x], x.length);
		expect(o.filter((_, i) => i % 2 === 0)).toEqual(x);
		expect(outline([x], 10)[0]).toBe(Math.min(...x.slice(0, 48)));
	});
});
