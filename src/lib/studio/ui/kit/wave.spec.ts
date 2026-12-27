import { describe, expect, it } from 'vitest';
import { PeakBuilder } from '../../audio/peaks';
import { columnBoxes, visiblePart, waveColumns, wantsSamples } from './wave';

/** A stretch of the peaks' own grid. */
const RATE = 1 << 16;
/** One of silence, one at half scale (up and down in turn), one at full. */
const sound = new Float32Array(3 * RATE);
for (let i = RATE; i < sound.length; i++) sound[i] = (i % 2 ? 1 : -1) * (i < 2 * RATE ? 0.5 : 1);
const builder = new PeakBuilder();
builder.add([sound]);
const peaks = builder.peaks();

describe('a waveform', () => {
	it('has the lowest and highest sample of each column', () => {
		expect([...waveColumns(peaks, 0, 3 * RATE, 3)].map((x) => Math.round(x * 10) / 10)).toEqual([
			0, 0, -0.5, 0.5, -1, 1
		]);
	});

	it('shows nothing before and after the sound', () => {
		const columns = waveColumns(peaks, 3 * RATE, 6 * RATE, 4);
		expect([...columns]).toEqual(new Array(8).fill(0));
	});

	it('reads the samples when it is closer than the peaks go, if it has them', () => {
		const [from, to] = [RATE - 2, RATE + 2];
		expect([wantsSamples(from, to, 4), wantsSamples(0, 3 * RATE, 100)]).toEqual([true, false]);
		const near = { from: RATE - 10, channels: [sound.subarray(RATE - 10, RATE + 10)] };
		// one sample a column: silence, silence, then the first two at half scale
		expect([...waveColumns(peaks, from, to, 4, near)]).toEqual([0, 0, 0, 0, -0.5, -0.5, 0.5, 0.5]);
		// samples of another place are no use
		const far = { from: 0, channels: [sound.subarray(0, 100)] };
		expect([...waveColumns(peaks, from, to, 4, far)]).toEqual([...waveColumns(peaks, from, to, 4)]);
	});

	it('leaves the end empty when the samples stop with the sound', () => {
		const end = { from: 3 * RATE - 2, channels: [sound.subarray(3 * RATE - 2)] };
		expect([...waveColumns(peaks, 3 * RATE - 2, 3 * RATE + 2, 4, end)]).toEqual([
			-1, -1, 1, 1, 0, 0, 0, 0
		]);
	});

	it('stands in the middle, with a line where it is silent, never outside', () => {
		const boxes = columnBoxes(Float32Array.from([0, 0, -0.5, 0.5, -3, 3]), 40);
		expect([...boxes]).toEqual([19.5, 1, 10, 20, 0, 40]);
		expect([...columnBoxes(Float32Array.from([-0.5, 0.5]), 40, 0.5)]).toEqual([15, 10]);
	});
});

describe('the part to draw', () => {
	it('is what the window shows and a little more', () => {
		const view = { left: 1000, width: 800 };
		expect(visiblePart(0, 5000, view)).toEqual({ offset: 800, width: 1200 });
		expect(visiblePart(1100, 100, view)).toEqual({ offset: 0, width: 100 });
		expect(visiblePart(3000, 100, view)).toBeNull();
	});
});
