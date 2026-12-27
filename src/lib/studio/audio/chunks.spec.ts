import { describe, expect, it } from 'vitest';
import { chunksOf, fadeGain, GRID, renderChunk, type Chunk } from './chunks';
import { CROSS, CUT, planProject } from './plan';
import { asset, clip, maxDifference, noise, project, source, take, track } from './test-project';

const BEAT = 24000;
const flat = asset([new Float32Array(48000 * 30).fill(1)]);
const planOf = (...clips: ReturnType<typeof clip>[]) =>
	planProject(project([track(clips)], [flat]));

async function sum(chunks: Chunk[], from: number, to: number) {
	const out = new Float32Array(to - from);
	for (const c of chunks) {
		const [ch] = await renderChunk(source, c);
		ch.forEach((x, i) => (out[c.at - from + i] += x));
	}
	return out;
}

describe('chunksOf', () => {
	it('gives the same pieces whatever stretch is asked for', () => {
		const plan = planOf(clip(0.3, 9, take(flat.id, 1)), clip(9.3, 5, take(flat.id, 9)));
		const all = chunksOf(plan, 5000, 300_000, { cut: 'before' });
		const seen = new Map<string, Chunk>();
		for (let at = 0; at < 300_000; at += 7001) {
			const near = { from: at, to: at + 30_000 };
			for (const c of chunksOf(plan, 5000, 300_000, { cut: 'before', near })) {
				expect(c.at + c.frames).toBeGreaterThan(near.from);
				seen.set(c.key, c);
			}
		}
		expect([...seen.keys()].sort()).toEqual(all.map((c) => c.key).sort());
		expect(Math.max(...all.map((c) => c.frames))).toBe(GRID);
	});

	it('changes only the pieces a change is heard in', () => {
		const a = clip(0, 8, take(flat.id, 1));
		const b = clip(8, 8, take(flat.id, 5));
		const other = asset(noise(20));
		const keys = (...c: Parameters<typeof planOf>) =>
			chunksOf(planProject(project([track(c)], [flat, other])), 0, 16 * BEAT, { cut: false }).map(
				(k) => k.key
			);
		const before = keys(a, b);
		const next = take(other.id, 5);
		const after = keys(a, { ...b, takes: [next], active: next.id });
		// of the first clip's four seconds only the last, which now ends in a crossfade
		expect(after.slice(0, 3)).toEqual(before.slice(0, 3));
		expect(before).not.toContain(after[3]);
		// a gain is the graph's business
		expect(keys({ ...a, gain: -3 }, { ...b, gain: -3 })).toEqual(before);
	});

	it('turns a loop round at equal power, with what starts on it whole', async () => {
		// the second clip begins where the loop ends, the first ends where it begins
		const plan = planOf(
			clip(0, 2, take(flat.id, 1)),
			clip(2, 4, take(flat.id, 3)),
			clip(6, 2, take(flat.id, 1))
		);
		const [from, to] = [2 * BEAT, 6 * BEAT];
		const out = await sum(chunksOf(plan, from, to, { cut: 'before' }), from - CUT, to);
		expect(out[CUT]).toBe(1);
		expect(out[0]).toBeLessThan(0.01);
		expect(out.at(-1)).toBeLessThan(0.01);
		const inside = planOf(clip(0, 9, take(flat.id, 1)));
		const cut = await sum(chunksOf(inside, from, to, { cut: 'before' }), from - CUT, to);
		// the end of one round and the start of the next lie over each other
		for (const i of [10, 120, 230]) {
			expect(cut[i] ** 2 + cut[to - from + i] ** 2).toBeCloseTo(1, 5);
		}
	});

	it('fades in inside a file that starts in the middle of a sound', async () => {
		const plan = planOf(clip(0, 4, take(flat.id, 1)), clip(4, 4, take(flat.id, 7)));
		const middle = await sum(chunksOf(plan, BEAT, 3 * BEAT, { cut: 'after' }), BEAT, 3 * BEAT);
		expect(middle[0]).toBeLessThan(0.01);
		expect(middle[CUT]).toBe(1);
		const onLine = await sum(
			chunksOf(plan, 4 * BEAT, 6 * BEAT, { cut: 'after' }),
			4 * BEAT,
			6 * BEAT
		);
		// what comes in before the line has no room for that where a file starts on it
		expect(onLine[0]).toBeLessThan(0.01);
		expect(onLine[CUT]).toBe(1);
	});

	it('leaves the attack of a note whole that begins where a file does', async () => {
		const midi = take(null, 0, {
			origin: { type: 'midi', name: '', instrument: 'piano' },
			notes: [{ start: 0, length: 1, pitch: 60, velocity: 1 }]
		});
		const plan = planOf(clip(2, 2, midi));
		const file = chunksOf(plan, 2 * BEAT, 4 * BEAT, { cut: 'after' });
		expect(file.length).toBeGreaterThan(0);
		expect(file.every((c) => c.cutIn === null)).toBe(true);
	});

	it('fades in what rings into a file, and not what is struck where it starts', async () => {
		const midi = (instrument: string, ...notes: [start: number, length: number, pitch: number][]) =>
			planOf(
				clip(
					0,
					8,
					take(null, 0, {
						origin: { type: 'midi', name: '', instrument },
						notes: notes.map(([start, length, pitch]) => ({ start, length, pitch, velocity: 1 }))
					})
				)
			);
		const [from, to] = [4 * BEAT, 8 * BEAT];
		const file = (plan: ReturnType<typeof midi>) =>
			sum(chunksOf(plan, from, to, { cut: 'after' }), from, to);
		const song = async (plan: ReturnType<typeof midi>) =>
			(await sum(chunksOf(plan, 0, 9 * BEAT, { cut: false }), 0, 11 * BEAT)).slice(from, to - CUT);
		// one clip over all the bars, as a file of notes comes in: nothing rings, so nothing changes
		const dry = midi('piano', [1, 0.5, 60], [4, 1, 64], [5, 1, 67]);
		expect(maxDifference((await file(dry)).slice(0, -CUT), await song(dry))).toBe(0);
		// nor where playing starts, or a loop turns round, just after a note played a little early
		const early = midi('piano', [1, 0.5, 60], [4 - 100 / BEAT, 1, 64]);
		const live = await sum(chunksOf(early, from, to, { cut: 'before' }), from - CUT, to);
		const played = await sum(chunksOf(early, 0, 9 * BEAT, { cut: false }), 0, 11 * BEAT);
		expect(maxDifference(live, played, 0, CUT, from - CUT)).toBe(0);
		// a chord held over the start, and an open hi-hat that the one on the start closes
		for (const [instrument, before, after] of [
			['piano', [3, 3, 60], [4, 1, 64]],
			['drums', [3.9, 0.1, 46], [4, 0.1, 42]]
		] as const) {
			const both = midi(instrument, [...before], [...after]);
			const struck = await file(midi(instrument, [...after]));
			const whole = await song(both);
			const out = await file(both);
			expect(maxDifference(whole.slice(0, CUT), struck.slice(0, CUT))).toBeGreaterThan(0.01);
			const fade = { frames: CUT, shape: 'power' } as const;
			const want = whole.map((x, i) => struck[i] + (x - struck[i]) * fadeGain(fade, i));
			expect(maxDifference(out.slice(0, CUT), want.slice(0, CUT))).toBeLessThan(1e-6);
			expect(maxDifference(out.slice(CUT, -CUT), whole.slice(CUT))).toBe(0);
		}
	});

	it('cuts a sound that goes on from clip to clip as it cuts the sound in one', async () => {
		const a = asset(noise(20));
		const of = (...clips: ReturnType<typeof clip>[]) => planProject(project([track(clips)], [a]));
		const one = of(clip(0, 12, take(a.id, 1)));
		const many = of(...[0, 4, 8].map((b) => clip(b, 4, take(a.id, 1 + b / 2))));
		const near = [-CROSS - 1, -CROSS, -CUT - 1, -CUT, -100, -1, 0, 1, 100, CUT, CROSS, 9000];
		for (const cut of ['before', 'after'] as const)
			for (const by of near) {
				const heard = async (plan: typeof one, from: number, to: number) => {
					const first = from - (cut === 'before' ? CUT : 0);
					return sum(chunksOf(plan, from, to, { cut }), first, to);
				};
				// from about the first line to the second, and from the first to about the second
				for (const [from, to] of [
					[4 * BEAT + by, 8 * BEAT],
					[4 * BEAT, 8 * BEAT + by]
				]) {
					const out = await heard(many, from, to);
					const whole = await heard(one, from, to);
					expect(maxDifference(out, whole), `${cut} ${from} to ${to}`).toBe(0);
					expect(Math.max(Math.abs(out[0]), Math.abs(out.at(-1)!))).toBeLessThan(0.002);
				}
			}
	});
});
