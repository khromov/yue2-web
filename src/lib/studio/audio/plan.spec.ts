import { describe, expect, it } from 'vitest';
import { CROSS, CUT, mixOf, placeInSound, planProject, type SoundSource } from './plan';
import {
	asset,
	clip,
	largestStep,
	maxDifference,
	noise,
	project,
	rendered,
	section,
	sounds,
	take,
	tone,
	track
} from './test-project';

const BEAT = 24000;
const sound = (s: unknown) => s as SoundSource;

describe('planProject', () => {
	it('puts clips where their sections are, and moves them with those', () => {
		const a = asset(noise(20));
		const [one, two] = [section(1), section(2)];
		const c = clip(1, 2, take(a.id), { sectionId: two.id });
		const p = project([track([c])], [a], { sections: [one, two] });
		const at = (q: typeof p) => sound(planProject(q).sources[0]);
		// it has its first sample at the clip's start: the fade is after that
		expect(at(p)).toMatchObject({ at: 5 * BEAT, frames: 2 * BEAT, offset: 0 });
		expect(at({ ...p, sections: [two, one] }).at).toBe(1 * BEAT);
		expect(planProject({ ...p, sections: [one] }).sources).toEqual([]);
		expect(planProject(p).frames).toBe(12 * BEAT);
	});

	it('joins clips that go on in one sound without touching a sample', async () => {
		const a = asset(noise(20));
		const clips = [0, 1.37, 2.9, 4].map((b, i, all) =>
			clip(b, (all[i + 1] ?? 6) - b, take(a.id, 1 + b / 2))
		);
		const plan = planProject(project([track(clips)], [a]));
		expect(plan.sources).toHaveLength(4); // one each: a change to one leaves the others
		const out = await rendered(plan);
		expect(maxDifference(out, sounds.get(a.id)![0], CUT, 6 * BEAT - CUT, 48000)).toBe(0);
	});

	it('never asks for what lies before a sound, also after one that is a frame short', async () => {
		// a loop of a bar of its own length rarely fills its bars to the frame
		const below: number[] = [];
		for (let tempo = 60; tempo <= 180; tempo++) {
			const frames = Math.floor((4 * 60 * 48000) / tempo) - 1;
			const [a, b] = [asset([new Float32Array(frames)]), asset([new Float32Array(frames)])];
			const clips = [clip(0, 4, take(a.id)), clip(4, 4, take(b.id))];
			const plan = planProject(project([track(clips)], [a, b], { tempo }));
			if (plan.sources.some((s) => sound(s).offset < 0)) below.push(tempo);
		}
		expect(below).toEqual([]);
		// nor when there is just enough before it for the fade, but not for the hole as well
		const [x, y] = [BEAT - 1, 48000 * 3].map((n) => asset([new Float32Array(n).fill(0.5)]));
		for (const before of [0, CUT, CUT + 1, CROSS, 4800]) {
			const clips = [clip(0, 1, take(x.id)), clip(1, 4, take(y.id, before / 48000))];
			const plan = planProject(project([track(clips)], [x, y]));
			expect(sound(plan.sources[1]).offset).toBeGreaterThanOrEqual(0);
			const out = await rendered(plan);
			expect(out[BEAT + CUT]).toBe(0.5);
			expect(out[BEAT + 40_000]).toBe(0.5);
			expect(largestStep(out)).toBeLessThan(0.005);
		}
	});

	it('crossfades two sounds before the bar line, at equal power', async () => {
		const [a, b] = [asset([new Float32Array(48000 * 9).fill(1)]), asset(tone(9, 1, 0))];
		const clips = [clip(0, 4, take(a.id, 1)), clip(4, 4, take(b.id, 1))];
		const old = await rendered(planProject(project([track(clips)], [a, b])));
		const swapped = [clip(0, 4, take(b.id, 1)), clip(4, 4, take(a.id, 1))];
		const next = await rendered(planProject(project([track(swapped)], [a, b])));
		const line = 4 * BEAT;
		// what ends is whole until the crossfade, what begins is whole from the line on
		expect(old[line - CROSS - 1]).toBe(1);
		expect(next[line]).toBe(1);
		expect(old[line]).toBe(0);
		for (const i of [line - 400, line - 240, line - 30])
			expect(old[i] ** 2 + next[i] ** 2).toBeCloseTo(1, 5);
	});

	it('fades 5 ms where a clip ends in nothing, or its sound has no more before it', async () => {
		const a = asset([new Float32Array(48000 * 4).fill(1)]);
		const lone = await rendered(planProject(project([track([clip(2, 2, take(a.id, 1))])], [a])));
		expect(lone[2 * BEAT]).toBe(1);
		expect(lone[2 * BEAT - CUT - 1]).toBe(0);
		expect(lone[4 * BEAT - 1]).toBeLessThan(0.01);
		expect(largestStep(lone)).toBeLessThan(0.01);
		const first = await rendered(planProject(project([track([clip(2, 2, take(a.id))])], [a])));
		expect(first[2 * BEAT - 1]).toBe(0);
		expect(largestStep(first)).toBeLessThan(0.01);
	});

	it('goes from one gain to another without a step or a dip', async () => {
		const a = asset([new Float32Array(48000 * 4).fill(1)]);
		const clips = [clip(0, 2, take(a.id, 1)), clip(2, 2, take(a.id, 2), { gain: -6 })];
		const out = await rendered(planProject(project([track(clips)], [a])));
		const line = 2 * BEAT;
		const low = 10 ** (-6 / 20);
		expect(out[line - CUT - 1]).toBe(1);
		expect(out[line]).toBeCloseTo(low, 6);
		expect(out[line - CUT / 2]).toBeCloseTo((1 + low) / 2, 2);
		expect(largestStep(out, line - CROSS, line + 10)).toBeLessThan(0.0025);
	});

	it('keeps the fades a person set, inside the clip', async () => {
		const a = asset([new Float32Array(48000 * 9).fill(1)]);
		const faded = clip(2, 4, take(a.id, 1), { fadeIn: 0.5, fadeOut: 1 });
		const out = await rendered(planProject(project([track([faded])], [a])));
		expect(out[2 * BEAT - 1]).toBe(0);
		expect(out[2 * BEAT + 12000]).toBeCloseTo(Math.SQRT1_2, 4);
		expect(out[2 * BEAT + 24000]).toBe(1);
		expect(out[6 * BEAT - 24000]).toBeCloseTo(Math.SQRT1_2, 4);
		// asked for between two clips of one sound, they are made there too
		const cut = [clip(0, 2, take(a.id, 1), { fadeOut: 0.2 }), clip(2, 2, take(a.id, 2))];
		const gap = await rendered(planProject(project([track(cut)], [a])));
		expect(gap[2 * BEAT - CUT - 1]).toBeLessThan(0.05);
	});

	it('reads a fitted sound stretched, with its late start taken off', () => {
		const a = asset(noise(20));
		const fitted = take(a.id, 4, { fit: { offset: 0.1, rate: 1.01, confidence: 1 } });
		const s = sound(planProject(project([track([clip(8, 4, fitted)])], [a])).sources[0]);
		expect(s.rate).toBe(1.01);
		// beat 8 lies 4 s after beat 0, which is 0.1 s into the sound as made
		expect(s.offset - s.at + 8 * BEAT).toBe(Math.round((0.1 / 1.01 + 4) * 48000));
		// and it ends where the stretched sound does
		const late = take(a.id, 18, { fit: { offset: 0.1, rate: 1.01, confidence: 1 } });
		const end = sound(planProject(project([track([clip(0, 8, late)])], [a])).sources[0]);
		expect(end.offset + end.frames).toBe(Math.round((20 * 48000) / 1.01));
	});

	it('leaves out what the sound does not have, and names sounds that are gone', () => {
		const a = asset(noise(1));
		const early = clip(0, 8, take(a.id, -0.5));
		const plan = planProject(project([track([early, clip(8, 1, take('gone'))])], [a]));
		expect(sound(plan.sources[0])).toMatchObject({ at: BEAT, offset: 0, frames: 48000 });
		expect(plan.sources).toHaveLength(1);
		expect(plan.missing).toEqual(['gone']);
	});

	it('plays the notes that begin in the clip, up to its end', () => {
		const notes = [
			{ start: 0, length: 1, pitch: 60, velocity: 1 },
			{ start: 1, length: 1, pitch: 62, velocity: 1 },
			{ start: 2, length: 9, pitch: 64, velocity: 1 },
			{ start: 5, length: 1, pitch: 65, velocity: 1 }
		];
		const midi = take(null, 0.5, {
			origin: { type: 'midi', name: '', instrument: 'pad' },
			notes
		});
		const plan = planProject(project([track([clip(4, 3, midi)])], []));
		const [s] = plan.sources;
		if (s.type !== 'notes') throw new Error('Not notes');
		expect(s.notes.map((n) => [n.pitch, n.at / BEAT, n.frames / BEAT])).toEqual([
			[62, 4, 1],
			[64, 5, 2]
		]);
		expect(plan.frames).toBe(7 * BEAT);
		expect(plan.end).toBeGreaterThan(plan.frames); // the pad rings on
	});
});

describe('placeInSound', () => {
	it('puts a drift too small to stretch for right by steps that every stem takes alike', () => {
		const fit = { offset: 0.05, rate: 1.0004, confidence: 1 };
		const at = (from: number) => placeInSound(fit, from);
		expect(at(0)).toEqual({ rate: 1, from: 0.05 });
		expect(at(10).from).toBeCloseTo(10.05, 9); // 4 ms off: not yet
		expect(at(60).from).toBeCloseTo(60.07, 9); // 24 ms off: two steps
		for (let from = 0; from < 300; from += 7.3) {
			const exact = fit.offset + from * fit.rate;
			expect(Math.abs(at(from).from - exact)).toBeLessThanOrEqual(0.005 + 1e-9);
		}
	});
});

describe('mixOf', () => {
	const mix = (o: object[], only?: number[]) => {
		const tracks = o.map((t) => track([], t));
		const p = { tracks, masterLevel: 0 };
		return mixOf(
			p,
			only?.map((i) => tracks[i].id)
		).tracks.map((t) => t.gain);
	};
	it('lets solo silence the others, and mute silence even a soloed track', () => {
		expect(mix([{}, { mute: true }])).toEqual([1, 0]);
		expect(mix([{}, { solo: true }, { solo: true, mute: true }])).toEqual([0, 1, 0]);
	});
	it('hears a track asked for by itself whatever they say', () => {
		expect(mix([{ mute: true }, { solo: true }], [0])).toEqual([1, 0]);
	});
	it('takes the bottom of the fader for silence', () => {
		expect(mix([{ level: -60 }, { level: -20 }])).toEqual([0, 0.1]);
	});
});
