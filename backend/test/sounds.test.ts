// A sound as it arrives: in pieces, too long, not at all any more; and who is held back.

import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BadSound, Gate, receiveSound } from '../src/sounds';

let dir: string;
let n = 0;
beforeAll(async () => (dir = await mkdtemp(join(tmpdir(), 'yue2-sounds-'))));
afterAll(() => rm(dir, { recursive: true, force: true }));

/** Pieces of these lengths, with a pause before each; `ends`: false: and then nothing, for ever. */
function sending(lengths: number[], { pause = 0, ends = true } = {}) {
	let gone = false;
	const body = new ReadableStream<Uint8Array>({
		async pull(c) {
			const length = lengths.shift();
			if (length === undefined) return ends ? c.close() : new Promise(() => {});
			await Bun.sleep(pause);
			if (!gone) c.enqueue(new Uint8Array(length).fill(7));
		},
		cancel: () => void (gone = true)
	});
	return new Request('http://x/', { method: 'POST', body });
}
const path = () => join(dir, `${n++}.f32`);
const limits = { most: 100, each: 8 };
const refused = (p: Promise<unknown>) =>
	p.then(
		() => null,
		(e: unknown) => (e instanceof BadSound ? e.status : e)
	);

describe('receiveSound', () => {
	test('writes what comes, in its order', async () => {
		const to = path();
		expect(await receiveSound(sending([3, 5, 40]), to, limits)).toBe(48);
		expect(Bun.file(to).size).toBe(48);
	});

	test('refuses one that is too long without its length being said, or no sound', async () => {
		expect(await refused(receiveSound(sending([60, 60]), path(), limits))).toBe(413);
		expect(await refused(receiveSound(sending([12]), path(), limits))).toBe(400);
		expect(await refused(receiveSound(sending([]), path(), limits))).toBe(400);
	});

	test('waits neither for ever nor for a drip that never ends, and lets go of the file', async () => {
		const to = path();
		const stalled = sending([8], { ends: false });
		expect(await refused(receiveSound(stalled, to, limits, { idleMs: 40 }))).toBe(408);
		await rm(to);
		const drip = sending(Array<number>(100).fill(1), { pause: 10 });
		const at = Date.now();
		expect(await refused(receiveSound(drip, path(), limits, { idleMs: 500, wholeMs: 80 }))).toBe(
			408
		);
		expect(Date.now() - at).toBeLessThan(400);
	});
});

test('Gate lets in so many of one, so many of all, and again who has left', () => {
	const gate = new Gate(1, 3);
	const a = gate.enter('a') as () => void;
	expect(gate.enter('a')).toBe('ip-busy');
	const here = [gate.enter(null), gate.enter(null)] as (() => void)[];
	expect(gate.enter('b')).toBe('queue-full');
	a();
	// leaving twice lets in one, not two
	a();
	expect(gate.size).toBe(2);
	expect(gate.enter('b')).toBeFunction();
	expect(gate.enter('c')).toBe('queue-full');
	here[0]!();
	expect([gate.has('a'), gate.has('b')]).toEqual([false, true]);
});
