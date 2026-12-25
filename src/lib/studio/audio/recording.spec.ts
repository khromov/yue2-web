import { describe, expect, it } from 'vitest';
import type { Pass } from './player';
import {
	assemble,
	findTests,
	nudge,
	recordedTake,
	roundsOf,
	TEST_GAP,
	testSound,
	trueChannels,
	type Packet
} from './recording';
import { noise } from './test-project';

const pass = (when: number, from: number, to = Infinity, countIn = 0, tempo = 120): Pass => ({
	when,
	from,
	to,
	countIn,
	over: false,
	tempo
});
const packet = (frame: number, ...channels: number[][]): Packet => ({
	frame,
	channels: channels.map((c) => Float32Array.from(c))
});

describe('assemble', () => {
	it('puts packets in their place and tells what was lost', () => {
		const long = Array.from({ length: 4 }, () => 0.5);
		const { channels, first, gaps } = assemble([
			packet(1000, long),
			packet(2000, long),
			packet(1004, long)
		]);
		expect(first).toBe(1000);
		expect(channels[0].length).toBe(1004);
		expect([...channels[0].slice(0, 9)]).toEqual([...long, ...long, 0]);
		expect(channels[0][1000]).toBe(0.5);
		expect(gaps).toEqual([{ at: 8 / 48000, seconds: 992 / 48000 }]);
	});

	it('bridges a hole of one block instead of jumping to silence', () => {
		const { channels, gaps } = assemble([packet(0, [1, 1]), packet(5, [0.2, 0.2])]);
		expect(gaps).toHaveLength(1);
		[1, 1, 0.8, 0.6, 0.4, 0.2, 0.2].forEach((x, i) => expect(channels[0][i]).toBeCloseTo(x, 6));
	});

	it('keeps both sides when an input turns stereo on the way', () => {
		const { channels } = assemble([packet(0, [0.1, 0.1]), packet(2, [0.2, 0.2], [0.3, 0.3])]);
		expect(channels.map((c) => c.map((x) => Math.round(x * 10)))).toEqual([
			Float32Array.from([1, 1, 2, 2]),
			Float32Array.from([1, 1, 3, 3])
		]);
	});
});

describe('trueChannels', () => {
	const [voice, other] = noise(0.1, 1, 2);
	it('finds the one microphone behind two sides', () => {
		const hiss = other.map((x) => x * 1e-4);
		expect(trueChannels([voice, voice.slice()])).toEqual([voice]);
		expect(trueChannels([voice, hiss])).toEqual([voice]);
		expect(trueChannels([hiss, voice])).toEqual([voice]);
	});
	it('leaves a real stereo input alone', () => {
		const room = voice.map((x, i) => x + 0.05 * other[i]);
		expect(trueChannels([voice, room])).toHaveLength(2);
		expect(trueChannels([voice, voice.map((x) => x / 4)])).toHaveLength(2);
	});
});

describe('roundsOf', () => {
	const LATENCY = 2400;
	it('takes the delay out, and the lead-in out of the take but not out of the sound', () => {
		// from beat 3 on, punched in at beat 4; the capture began before the count-in
		const played = [pass(100_000, 72_000, Infinity, 48_000)];
		const sound = { first: 40_000, frames: 200_000 };
		const [round, ...more] = roundsOf(played, sound, LATENCY, { from: 4, to: null });
		expect(more).toEqual([]);
		expect(round.start).toBe(4);
		// beat 4 is computed at frame 124000 and sung into the sound 2400 frames later
		expect(round.from).toBe((124_000 + LATENCY - 40_000) / 48000);
		expect(round.length).toBeCloseTo((200_000 - round.from * 48000) / 24000, 9);
		const [short] = roundsOf(played, sound, LATENCY, { from: 4, to: 6 });
		expect(short.length).toBe(2);
	});

	it('makes a take of every round of a loop, without the scrap at the end', () => {
		const rounds = [0, 1, 2, 3].map((i) => pass(50_000 + i * 48_000, 24_000, 72_000));
		const sound = { first: 50_000, frames: 3 * 48_000 + LATENCY + 5000 };
		const takes = roundsOf(rounds, sound, LATENCY, { from: 1, to: null });
		expect(takes.map((t) => [t.start, t.length])).toEqual([
			[1, 2],
			[1, 2],
			[1, 2]
		]);
		expect(takes.map((t) => t.from)).toEqual([0.05, 1.05, 2.05]);
	});

	it('goes by the tempo each part was played at', () => {
		// four beats at 120, then on from beat 4 at 60
		const played = [pass(48_000, 0), pass(144_000, 192_000, Infinity, 0, 60)];
		const sound = { first: 0, frames: 240_000 };
		const rounds = roundsOf(played, sound, 0, { from: 1, to: 5 });
		expect(rounds.map((r) => [r.start, r.length, r.from])).toEqual([
			[1, 3, 1.5],
			[4, 1, 3]
		]);
	});

	it('gives nothing when it was stopped in the count-in', () => {
		const played = [pass(100_000, 0, Infinity, 96_000)];
		const sound = { first: 1000, frames: 60_000 };
		expect(roundsOf(played, sound, LATENCY, { from: 0, to: null })).toEqual([]);
	});
});

describe('nudge', () => {
	it('moves what is heard later, and the delay that is on record with it', () => {
		const r = { channels: [], frames: 0, rounds: [], latency: 0.05, gaps: [], peak: 0 };
		const t = recordedTake(r, { start: 4, length: 4, from: 2 }, 'sound');
		const later = nudge(t, 0.01);
		expect(later.from).toBeCloseTo(1.99, 9);
		expect(later.origin).toEqual({ type: 'recording', latency: 0.04 });
		expect(t.from).toBe(2);
	});
});

describe('findTests', () => {
	/** What a microphone hears: the sounds late, soft, upside down, with the room and noise. */
	function heard(delay: number, level: number, hiss: number) {
		const starts = Array.from({ length: 6 }, (_, i) => 3000 + i * TEST_GAP * 48000);
		const out = noise(3.6, 11)[0].map((x) => x * hiss);
		const sound = testSound();
		for (const s of starts)
			sound.forEach((x, i) => {
				out[s + delay + i] -= x * level;
				out[s + delay + 700 + i] -= 0.5 * x * level; // off the wall
			});
		return { out, starts };
	}

	it('finds the delay to a fraction of a millisecond', () => {
		for (const delay of [310, 4000, 15_001]) {
			const { out, starts } = heard(delay, 0.05, 0.02);
			const found = findTests(out, starts);
			expect(found).toMatchObject({ heard: 6 });
			expect(Math.abs(found!.latency * 48000 - delay)).toBeLessThanOrEqual(3);
			expect(found!.spread).toBeLessThan(0.0002);
		}
	});

	it('does without the first ones when the input opened late', () => {
		const { out, starts } = heard(2000, 0.05, 0.01);
		const cut = 6000;
		const found = findTests(
			out.slice(cut),
			starts.map((s) => s - cut)
		);
		expect(found!.heard).toBe(5);
		expect(found!.latency).toBeCloseTo(2000 / 48000, 4);
	});

	it('says so when there is nothing to hear', () => {
		const { out, starts } = heard(2000, 0.0005, 0.1);
		expect(findTests(out, starts)).toBeNull();
		expect(findTests(new Float32Array(150_000), starts)).toBeNull();
	});
});
