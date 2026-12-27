import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Project } from '../model';
import type { AudioHost } from './context';
import { CLICK_FRAMES, clickSound } from './metronome';
import { CUT } from './plan';
import { Player, type PlayState } from './player';
import type { SampleSource } from './sound';
import { TestContext } from './test-context';
import {
	asset,
	clip,
	largestStep,
	maxDifference,
	noise,
	project,
	sounds,
	source,
	take,
	tone,
	track
} from './test-project';

const BEAT = 24000;

beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

/** A player on a context that only runs when told to, straight to the speakers. */
function rig(p: Project, from: SampleSource = source) {
	const ctx = new TestContext();
	const states: [PlayState, boolean][] = [];
	const errors: string[] = [];
	const host = {
		open: () => Promise.resolve(ctx.asContext),
		use: () => () => {},
		output: () =>
			Promise.resolve({ input: ctx.destination, delay: 0, onGain: null, close: () => {} })
	} as unknown as AudioHost;
	const player = new Player(from, {
		host,
		onState: (s, ended) => states.push([s, ended]),
		onError: (e) => errors.push(e.message)
	});
	player.update(p);
	return { ctx, player, states, errors };
}

/** Some of the sounds come so many ms after they are asked for. */
const late = (ms: Record<string, number>): SampleSource => ({
	read: async (id, from, frames, rate) => {
		if (ms[id]) await new Promise((r) => setTimeout(r, ms[id]));
		return source.read(id, from, frames, rate);
	}
});

const samples = (id: string) => sounds.get(id)![0];

/** The largest step of a sine by itself. */
const steepest = (level: number, hz: number) => (level * 2 * Math.PI * hz) / 48000;

describe('Player', () => {
	it('plays every sample on its frame, from any beat', async () => {
		const a = asset(noise(9));
		const clips = [clip(0, 3, take(a.id, 1)), clip(3, 5, take(a.id, 2.5))];
		const { ctx, player } = rig(project([track(clips)], [a]));
		await player.play({ from: 1.25 });
		await ctx.run(2);
		const [pass] = player.history;
		// what is heard is what was computed a buffer ago
		expect(player.beat).toBeCloseTo(1.25 + (ctx.frame - 480 - pass.when) / BEAT, 6);
		const song = 1.25 * BEAT;
		const out = ctx.output;
		// before the start it comes in over 5 ms, then all is as it was made
		const from = 48000 + song; // the clip has the sound from its second second on
		const shift = pass.when - from;
		expect(maxDifference(samples(a.id), out[0], from, from + 80_000, shift)).toBeLessThan(1e-7);
		expect(out[1]).toEqual(out[0]);
		expect(out[0].findIndex((x) => x !== 0)).toBeGreaterThanOrEqual(pass.when - CUT);
		expect(player.late).toBe(0);
	});

	it('swaps a changed take without a click and leaves the other tracks as they were', async () => {
		const [a, b, c] = [asset(noise(9)), asset(tone(9, 100)), asset(tone(9, 140))];
		const [one, two] = [take(b.id), take(c.id)];
		const left = track([clip(0, 16, take(a.id))], { pan: -1 });
		const right = track([{ ...clip(0, 16, one), takes: [one, two] }], { pan: 1 });
		const p = project([left, right], [a, b, c]);
		const { ctx, player } = rig(p);
		await player.play();
		await ctx.run(0.7);
		const asked = ctx.frame;
		const started = ctx.started.length;
		player.update({
			...p,
			tracks: [left, { ...right, clips: [{ ...right.clips[0], active: two.id }] }]
		});
		await ctx.run(0.8);
		const zero = player.history[0].when;
		const [l, r] = ctx.output;
		const mono = Math.SQRT2; // a mono sound hard to one side
		const [old, now] = [a, c].map((s) => samples(s.id).map((x) => x * mono));
		expect(maxDifference(old, l, CUT, 60_000, zero)).toBeLessThan(1e-6);
		// the new take is on in a tenth of a second, in its place in the song
		const at = asked + 4800 - zero;
		expect(maxDifference(now, r, at, at + 20_000, zero)).toBeLessThan(1e-6);
		expect(largestStep(r, zero, zero + 60_000)).toBeLessThan(steepest(0.3 * mono, 140) * 1.1);
		// only the changed track was started anew
		expect(ctx.started.length - started).toBeLessThanOrEqual(6);
	});

	it('moves faders while it plays, without starting anything again', async () => {
		const a = asset(tone(20, 60));
		const t = track([clip(0, 30, take(a.id))]);
		const p = project([t], [a]);
		const { ctx, player } = rig(p);
		await player.play();
		await ctx.run(0.5);
		const started = ctx.started.length;
		player.update({ ...p, tracks: [{ ...t, mute: true }] });
		await ctx.run(0.3);
		const [quiet] = ctx.output;
		expect(Math.max(...quiet.slice(-4800).map(Math.abs))).toBeLessThan(1e-6);
		player.update({ ...p, tracks: [{ ...t, clips: [{ ...t.clips[0], gain: -20 }] }] });
		await ctx.run(0.3);
		const [out] = ctx.output;
		expect(Math.max(...out.slice(-4800).map(Math.abs))).toBeCloseTo(0.03, 3);
		expect(largestStep(out, 24000)).toBeLessThan(steepest(0.3, 60) + 0.3 / 300);
		// the pieces for the time that passed, no more
		expect(ctx.started.length - started).toBeLessThanOrEqual(2);
	});

	it('loops on the frame, and follows another loop', async () => {
		const a = asset(noise(20));
		const { ctx, player } = rig(project([track([clip(0, 30, take(a.id))])], [a]));
		player.setLoop({ from: 1, to: 2 });
		await player.play();
		await ctx.run(1.8);
		const rounds = player.history;
		expect(rounds[0].from).toBe(BEAT);
		const [out] = ctx.output;
		for (const [i, r] of rounds.slice(0, 3).entries()) {
			expect(r.when).toBe(rounds[0].when + i * BEAT);
			// each round is the song again; only its last 5 ms belong to the next one too
			const off = maxDifference(samples(a.id), out, BEAT, 2 * BEAT - CUT, r.when - BEAT);
			expect(off).toBeLessThan(1e-7);
		}
		expect(player.beat).toBeGreaterThanOrEqual(1);
		expect(player.beat).toBeLessThan(2);
		player.setLoop({ from: 0, to: 1 }); // it is past its end: over to its start
		await ctx.run(0.2);
		expect(player.beat).toBeLessThan(1);
		player.setLoop(null);
		await ctx.run(1);
		expect(player.beat).toBeGreaterThan(1.5);
	});

	it('loops a clip out of one sound without a click, and plays on into the next', async () => {
		const a = asset(tone(20, 100));
		const clips = [0, 1, 2].map((b) => clip(b, 1, take(a.id, 1.0013 + b / 2)));
		const { ctx, player } = rig(project([track(clips)], [a]));
		player.setLoop({ from: 1, to: 2 });
		await player.play();
		await ctx.run(1.6);
		player.setLoop(null);
		await ctx.run(1.2);
		const [out] = ctx.output;
		expect(largestStep(out)).toBeLessThan(steepest(0.3, 100) * 1.7);
		const { when, from } = player.history.at(-1)!;
		const shift = when - from;
		const sample = Math.round(1.0013 * 48000);
		const heard = out.subarray(from + shift, 3 * BEAT - CUT + shift);
		expect(maxDifference(heard, samples(a.id), 0, heard.length, from + sample)).toBeLessThan(1e-7);
	});

	it('starts where it stands, unless that is outside the loop or the end', async () => {
		const a = asset(tone(9, 100));
		const { ctx, player } = rig(project([track([clip(0, 8, take(a.id))])], [a]));
		const starts = async () => {
			await player.play();
			await ctx.run(0.1);
			player.stop();
			return player.history[0].from / BEAT;
		};
		player.seek(3);
		expect(player.beat).toBe(3);
		expect(await starts()).toBe(3);
		player.seek(8);
		expect(await starts()).toBe(0);
		player.setLoop({ from: 2, to: 4 });
		player.seek(6);
		expect(await starts()).toBe(2);
		await player.play({ from: 6 }); // asked for by name: it plays on beyond the loop
		await ctx.run(0.3);
		expect(player.beat).toBeGreaterThan(6);
	});

	it('keeps the beat when the tempo changes', async () => {
		const a = asset(tone(20, 100));
		const p = project([track([clip(0, 30, take(a.id))])], [a]);
		const { ctx, player } = rig(p);
		await player.play({ from: 4 });
		await ctx.run(0.5);
		const before = player.beat;
		player.update({ ...p, tempo: 60 });
		await ctx.run(1);
		const seconds = player.beat - before;
		expect(seconds).toBeGreaterThan(0.99);
		expect(seconds).toBeLessThan(1.2); // some of it was still at the old tempo
		// for 10 ms both places of the tone are heard, but nothing jumps
		expect(largestStep(ctx.output[0])).toBeLessThan(steepest(0.3, 100) * 1.7);
	});

	it('changes the tempo within a moment and without a hole, though samples take time', async () => {
		const a = asset([new Float32Array(48000 * 20).fill(0.3)]);
		const p = project([track([clip(0, 32, take(a.id))])], [a]);
		for (const [ms, within] of [
			[10, 0.2],
			[150, 0.6]
		] as const) {
			// prettier-ignore
			const { ctx, player } = rig(p, late({ [a.id]: ms }));
			void player.play();
			await ctx.run(1);
			const asked = ctx.frame;
			player.update({ ...p, tempo: 90 });
			await ctx.run(1.5);
			const now = player.history.at(-1)!;
			expect(now.tempo).toBe(90);
			expect((now.when - asked) / 48000).toBeLessThan(within);
			expect(Math.min(...ctx.output[0].slice(asked))).toBeGreaterThan(0.2);
			expect(player.late).toBe(0);
		}
	});

	it('starts in time though the clock stood still while the samples were computed', async () => {
		const a = asset(noise(9));
		let ctx: TestContext | null = null;
		const slow: SampleSource = {
			read: (...of) => {
				ctx?.compute(0.1);
				return source.read(...of);
			}
		};
		const r = rig(project([track([clip(0, 16, take(a.id, 1))])], [a]), slow);
		ctx = r.ctx;
		ctx.stubMessages();
		await r.player.play();
		await ctx.run(0.5);
		const zero = r.player.history[0].when;
		expect(zero).toBeGreaterThan(9600); // two pieces of 0.1 s were computed first
		const [out] = ctx.output;
		const from = 48000 + CUT; // it fades in at the song's start
		expect(maxDifference(samples(a.id), out, from, 68_000, zero - 48000)).toBeLessThan(1e-7);
	});

	it('counts in on the beat before it starts', async () => {
		const a = asset([new Float32Array(48000 * 4).fill(0)]);
		const { ctx, player, states } = rig(project([track([clip(0, 8, take(a.id))])], [a]));
		await player.play({ countIn: 1 });
		await ctx.run(0.2);
		expect([player.state, player.countdown, player.beat]).toEqual(['counting', 4, 0]);
		await ctx.run(1.6);
		expect(player.countdown).toBe(1);
		player.setMetronome(true);
		await ctx.run(0.9);
		expect([player.state, player.countdown]).toEqual(['playing', null]);
		expect(states.map(([s]) => s)).toEqual(['starting', 'counting', 'playing']);
		const zero = player.history[0].when;
		const [out] = ctx.output;
		const clicks: [number, boolean][] = [
			[-4, true],
			[-3, false],
			[-1, false],
			[0, true],
			[1, false]
		];
		for (const [beat, accent] of clicks) {
			const at = zero + beat * BEAT;
			expect(maxDifference(clickSound(accent), out, 0, CLICK_FRAMES, at)).toBeLessThan(1e-6);
		}
	});

	it('counts in with all its clicks where a beat falls between two frames', async () => {
		const a = asset([new Float32Array(48000 * 60)]);
		const p = project([track([clip(0, 64, take(a.id))])], [a], { tempo: 91 });
		const { ctx, player } = rig(p);
		await player.play({ from: 8, countIn: 1 });
		await ctx.run(3);
		const start = player.history[0].when;
		const [out] = ctx.output;
		for (const [i, accent] of [true, false, false, false].entries()) {
			const at = start + Math.round(((4 + i) * 60 * 48000) / 91) - player.history[0].from;
			expect(maxDifference(clickSound(accent), out, 0, CLICK_FRAMES, at)).toBeLessThan(1e-6);
		}
	});

	it('counts in to a short loop until that begins', async () => {
		const a = asset(tone(20, 100));
		const { ctx, player } = rig(project([track([clip(0, 32, take(a.id))])], [a]));
		player.setLoop({ from: 0, to: 2 }); // its next rounds are planned long before it starts
		await player.play({ countIn: 1 });
		const start = player.history[0].when + 480; // heard a buffer later
		while (ctx.frame < start - 960) {
			const left = Math.ceil((start - ctx.frame) / BEAT - 1e-3);
			expect([player.state, player.countdown]).toEqual(['counting', Math.min(4, left)]);
			await ctx.run(0.05);
		}
		await ctx.run(0.2);
		expect([player.state, player.countdown]).toEqual(['playing', null]);
		expect(player.beat).toBeLessThan(1);
	});

	it('counts on when the tempo changes in the count-in', async () => {
		const a = asset([new Float32Array(48000 * 20)]);
		const p = project([track([clip(0, 32, take(a.id))])], [a]);
		const { ctx, player } = rig(p);
		await player.play({ from: 4, countIn: 2 });
		await ctx.run(1.25);
		expect([player.state, player.countdown, player.beat]).toEqual(['counting', 6, 4]);
		player.update({ ...p, tempo: 60 });
		await ctx.run(1);
		expect([player.state, player.countdown, player.beat]).toEqual(['counting', 5, 4]);
		await ctx.run(5.5);
		expect([player.state, player.countdown]).toEqual(['playing', null]);
		const last = player.history.at(-1)!;
		expect([last.from, last.tempo]).toEqual([4 * 48000, 60]);
		// the clicks that were left, a second apart now
		const [out] = ctx.output;
		for (const beat of [-4, -3, -2, -1]) {
			const at = last.when + beat * 48000;
			expect(maxDifference(clickSound(beat === -4), out, 0, CLICK_FRAMES, at)).toBeLessThan(1e-6);
		}
	});

	it('stops at the end by itself, and goes silent within 10 ms of being stopped', async () => {
		const a = asset([new Float32Array(48000 * 9).fill(0.5)]);
		const p = project([track([clip(0, 1, take(a.id))])], [a]);
		const short = rig(p);
		await short.player.play();
		await short.ctx.run(0.9);
		expect(short.states.at(-1)).toEqual(['stopped', true]);
		expect(short.player.beat).toBe(1);

		const { ctx, player } = rig(project([track([clip(0, 16, take(a.id))])], [a]));
		await player.play();
		await ctx.run(0.5);
		const beat = player.stop();
		expect(player.beat).toBe(beat);
		await ctx.run(0.3);
		const [out] = ctx.output;
		expect(largestStep(out)).toBeLessThan(0.005);
		expect(Math.max(...out.slice(-9600))).toBe(0);
	});

	it('plays on without a sound that cannot be read, and says so once', async () => {
		const a = asset(tone(9, 100));
		const gone = { ...a, id: 'gone' };
		const p = project(
			[track([clip(0, 9, take(a.id))]), track([clip(0, 9, take('gone'))])],
			[a, gone]
		);
		const { ctx, player, errors } = rig(p);
		await player.play();
		await ctx.run(1.5);
		expect(errors).toEqual(['No sound gone']);
		expect(Math.max(...ctx.output[0])).toBeCloseTo(0.3, 3);
	});

	it('plays a track that was deleted and brought back, whenever that was', async () => {
		const a = asset([new Float32Array(48000 * 20).fill(0.3)]);
		const p = project([track([clip(0, 32, take(a.id))])], [a]);
		const without = { ...p, tracks: [] };
		const other = project([track([clip(0, 32, take(a.id))])], [a], { id: 'other' });
		for (const [between, wait] of [
			[without, 0],
			[without, 2],
			[other, 2]
		] as const) {
			// prettier-ignore
			const { ctx, player } = rig(p);
			await player.play();
			await ctx.run(0.3);
			player.stop();
			await ctx.run(0.3);
			player.update(between);
			await ctx.run(wait);
			player.update(p);
			await player.play({ from: 0 });
			await ctx.run(2);
			const zero = player.history[0].when;
			const [out] = ctx.output;
			expect(Math.min(...out.slice(zero + CUT, ctx.frame))).toBeCloseTo(0.3, 6);
		}
	});

	it('goes on with a track that comes back before the change had its samples', async () => {
		const [a, b] = [0.3, 0.1].map((x) => asset([new Float32Array(48000 * 20).fill(x)]));
		const t = track([clip(0, 32, take(a.id))]);
		const p = project([t], [a, b]);
		const { ctx, player } = rig(p, late({ [b.id]: 600 }));
		await player.play();
		await ctx.run(0.5);
		// the slow sound holds up the swap; meanwhile the deleted track is there again
		player.update({ ...p, tracks: [track([clip(0, 32, take(b.id))])] });
		await ctx.run(0.1);
		player.update(p);
		await ctx.run(0.2);
		const back = ctx.frame;
		await ctx.run(2.5);
		expect(Math.min(...ctx.output[0].slice(back))).toBeCloseTo(0.3, 6);
	});

	it('shows the level of a track that was deleted and brought back', async () => {
		const a = asset([new Float32Array(48000 * 20).fill(0.3)]);
		const [t, u] = [track([clip(0, 32, take(a.id))]), track([clip(0, 32, take(a.id))])];
		const p = project([t, u], [a]);
		const { ctx, player } = rig(p);
		const peaks = () => {
			const { tracks, master } = player.levels();
			return [tracks.get(t.id)?.peak, tracks.get(u.id)?.peak, master.peak];
		};
		expect(peaks()).toEqual([0, 0, 0]);
		await player.play();
		await ctx.run(0.5);
		player.levels();
		await ctx.run(0.1);
		const before = peaks();
		player.update({ ...p, tracks: [u] });
		await ctx.run(0.05);
		player.update(p);
		await ctx.run(1.5);
		player.levels();
		await ctx.run(0.1);
		for (const seen of [before, peaks()])
			[0.3, 0.3, 0.6].forEach((x, i) => expect(seen[i]).toBeCloseTo(x, 6));
		player.stop();
		expect(peaks()).toEqual([0, 0, 0]);
	});

	it('keeps an edit whose samples were still on their way when it was stopped', async () => {
		const [a, b] = [0.3, 0.1].map((x) => asset([new Float32Array(48000 * 20).fill(x)]));
		const [one, two] = [take(a.id), take(b.id)];
		const t = track([{ ...clip(0, 16, one), takes: [one, two] }]);
		const p = project([t], [a, b]);
		const edited = { ...p, tempo: 60, tracks: [{ ...t, clips: [{ ...t.clips[0], active: two.id }] }] }; // prettier-ignore
		for (const stops of [true, false]) {
			const { ctx, player } = rig(p, late({ [b.id]: 300 }));
			await player.play();
			await ctx.run(0.5);
			player.update(edited);
			await ctx.run(0.05);
			if (stops) {
				player.stop();
				expect(player.tempo).toBe(60);
				await ctx.run(3);
			}
			// or started again from another place while it plays
			const started = player.play({ from: 0 });
			await ctx.run(1);
			await started;
			expect([player.tempo, player.length]).toEqual([60, 16]);
			expect(ctx.output[0].at(-1)).toBeCloseTo(0.1, 6);
		}
	});

	it('does not wait for samples that nobody needs any more', async () => {
		const [a, b] = [0.3, 0.1].map((x) => asset([new Float32Array(48000 * 20).fill(x)]));
		const [t, u] = [track([clip(0, 16, take(a.id))]), track([clip(0, 16, take(b.id))])];
		const p = project([t], [a, b]);
		const { ctx, player } = rig(p, late({ [b.id]: 60_000 }));
		await player.play();
		await ctx.run(0.5);
		player.update({ ...p, tracks: [t, u] });
		player.stop();
		player.update(p);
		void player.play({ from: 0 });
		await ctx.run(0.3);
		expect(player.state).toBe('playing');
	});

	it('has the faders in place from the first sample when they were moved while stopped', async () => {
		const a = asset([new Float32Array(48000 * 20).fill(0.5)]);
		const t = track([clip(0, 32, take(a.id, 1))]);
		const p = project([t], [a]);
		const [c] = t.clips;
		const cases: [Project, number, number][] = [
			[{ ...p, tracks: [{ ...t, clips: [{ ...c, gain: -20 }] }] }, 0.05, 0.05],
			[{ ...p, tracks: [{ ...t, mute: true }] }, 0, 0],
			[{ ...p, tracks: [{ ...t, level: -20, pan: 1 }] }, 0, 0.05 * Math.SQRT2],
			[{ ...p, masterLevel: -20 }, 0.05, 0.05]
		];
		for (const wait of [0, 1])
			// 0: the context sleeps, so its clock has stood still since
			for (const [q, left, right] of cases) {
				const { ctx, player } = rig(p);
				await player.play();
				await ctx.run(0.5);
				player.stop();
				await ctx.run(0.5);
				player.update(q);
				await ctx.run(wait);
				await player.play({ from: 4 });
				await ctx.run(0.2);
				const at = player.history[0].when;
				const sides = ctx.output.map((x) => [...x.slice(at, at + 4800)]);
				[left, right].forEach((x, i) => {
					expect(Math.max(...sides[i])).toBeCloseTo(x, 6);
					expect(Math.min(...sides[i])).toBeCloseTo(x, 6);
				});
			}
	});

	it('does not go back to an old gain when an older change comes through first', async () => {
		const [a, b, c] = [0.3, 0.1, 0.1].map((x) => asset([new Float32Array(48000 * 20).fill(x)]));
		const t = track([clip(0, 32, take(a.id))]);
		const p = project([t], [a, b, c]);
		const { ctx, player } = rig(p, late({ [b.id]: 300, [c.id]: 900 }));
		await player.play();
		await ctx.run(0.5);
		const [slow, slower] = [b, c].map((s) => track([clip(0, 32, take(s.id))], { mute: true }));
		player.update({ ...p, tracks: [t, slow] });
		await ctx.run(0.05);
		const quiet = { ...t, clips: [{ ...t.clips[0], gain: -20 }] };
		player.update({ ...p, tracks: [quiet, slow, slower] });
		await ctx.run(0.2);
		const settled = ctx.frame;
		await ctx.run(1.5);
		expect(Math.max(...ctx.output[0].slice(settled))).toBeCloseTo(0.03, 6);
	});

	it('takes a loop or a tempo that is set in the moment it starts', async () => {
		const a = asset([new Float32Array(48000 * 20)]);
		const p = project([track([clip(0, 32, take(a.id))])], [a]);
		const { ctx, player } = rig(p);
		await player.play({ from: 1 });
		player.setLoop({ from: 0, to: 2 });
		await ctx.run(1);
		expect(player.beat).toBeLessThan(2);
		const other = rig(p);
		await other.player.play({ from: 8 });
		other.player.update({ ...p, tempo: 60 });
		await other.ctx.run(1);
		expect(other.player.beat).toBeGreaterThan(8.8);
		expect(other.player.beat).toBeLessThan(9.1);
	});

	it('lets the old take play until a slow new one is there', async () => {
		const [a, b] = [0.3, 0.1].map((x) => asset([new Float32Array(480_000).fill(x)]));
		const [one, two] = [take(a.id), take(b.id)];
		const t = track([{ ...clip(0, 16, one), takes: [one, two] }]);
		const p = project([t], [a, b]);
		const { ctx, player } = rig(p, late({ [b.id]: 400 }));
		await player.play();
		await ctx.run(0.5);
		const asked = ctx.frame;
		player.update({ ...p, tracks: [{ ...t, clips: [{ ...t.clips[0], active: two.id }] }] });
		await ctx.run(1);
		const [out] = ctx.output;
		expect(Math.min(...out.slice(asked, asked + 19_000))).toBeCloseTo(0.3, 6);
		expect(Math.min(...out.slice(asked))).toBeCloseTo(0.1, 6); // never a hole
		expect(out.at(-1)).toBeCloseTo(0.1, 6);
	});
});
