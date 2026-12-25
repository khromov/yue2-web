import { describe, expect, it } from 'vitest';
import { bandJobs } from './band';
import { silenceNewStart } from './ending';
import { make } from './run';
import { SELECTION, testSection, testSong, testTools } from './test-tools';

const RATE = 48000;

/** Planar stereo: a tone at each stretch's level, 0 for silence. */
function sound(...stretches: [seconds: number, level: number][]) {
	const n = Math.round(stretches.reduce((sum, [s]) => sum + s, 0) * RATE);
	const planar = new Float32Array(2 * n);
	let at = 0;
	for (const [seconds, level] of stretches)
		for (const to = at + Math.round(seconds * RATE); at < to; at++)
			planar[at] = planar[n + at] = level * Math.sin(at / 20);
	return planar;
}
const peak = (x: Float32Array) => x.reduce((m, v) => Math.max(m, Math.abs(v)), 0);

describe('a song that begins again after its end', () => {
	it('is silent from there on both sides, and as it was before', () => {
		const x = sound([4, 0.5], [2, 0], [0.7, 0.1], [0.4, 0.5]);
		const was = x.slice();
		expect(silenceNewStart(x, 6.7)).toBe(6 * RATE);
		const n = x.length / 2;
		expect(x.subarray(0, 6 * RATE)).toEqual(was.subarray(0, 6 * RATE));
		expect(peak(x.subarray(6 * RATE, n))).toBe(0);
		expect(x.subarray(n, n + 6 * RATE)).toEqual(was.subarray(n, n + 6 * RATE));
		expect(peak(x.subarray(n + 6 * RATE))).toBe(0);
	});

	it.each<[string, Float32Array, number]>([
		['a song that plays to its end', sound([6, 0.5]), 6],
		['one that dies away and stays silent', sound([4, 0.5], [2, 0]), 6],
		['a last chord after a short rest', sound([4, 0.5], [0.8, 0], [0.9, 0.5]), 5.7],
		['a last chord long before the end', sound([4, 0.5], [1.5, 0], [1.2, 0.5]), 6.7],
		['a sound shorter than what is looked at', sound([0.5, 0.5]), 0.5]
	])('leaves %s', (_, x, end) => {
		const was = x.slice();
		expect(silenceNewStart(x, end)).toBeNull();
		expect(x).toEqual(was);
	});

	it('is stored without it, a stem made alone as it is', async () => {
		const p = testSong([testSection('verse', 4)]);
		// a seed of its own: the stand-in's level comes from it, and one in 300 is too low to be heard
		const [job] = bandJobs(p, SELECTION, { seeds: [{ lmSeed: 17, seed: 1 }] });
		for (const [kind, silent] of [
			['band', true],
			['solo', false]
		] as const) {
			const tools = testTools();
			const render = tools.engine.render.bind(tools.engine);
			tools.engine.render = async (...args) => {
				const made = await render(...args);
				const n = made.audio.length / 2;
				// silence, and something new in the last half second
				for (const from of [0, n]) made.audio.fill(0, from + n - 2 * RATE, from + n - RATE / 2);
				return made;
			};
			const { assets } = await make(tools, { ...job, kind });
			const { planar } = await tools.sounds.readWholeSound(assets[0].id);
			const n = planar.length / 2;
			expect(peak(planar.subarray(0, n - 2 * RATE))).toBeGreaterThan(0);
			expect(peak(planar.subarray(n - RATE / 2, n)) === 0).toBe(silent);
		}
	});
});
