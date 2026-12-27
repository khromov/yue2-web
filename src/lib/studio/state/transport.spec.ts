import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AudioHost } from '../audio/context';
import { TestContext } from '../audio/test-context';
import { asset, clip, noise, source, sounds, take, track } from '../audio/test-project';
import { testSection, testSong } from '../make/test-tools';
import type { Project, Song } from '../model';
import { StudioDocument } from './document.svelte';
import { Setup } from './setup.svelte';
import { Transport } from './transport.svelte';
import { Tunes } from './tunes.svelte';
import { View } from './view.svelte';

beforeEach(() => {
	vi.useFakeTimers();
	vi.stubGlobal('requestAnimationFrame', (f: (now: number) => void) =>
		setTimeout(() => f(performance.now()), 16)
	);
});
afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

/** Three sections of 2 bars at 100: they begin at beats 0, 8 and 16; a beat is 0.6 s. */
const sections = [testSection('verse', 2), testSection('chorus', 2), testSection('outro', 2)];
const song = (over: Partial<Project> = {}) => testSong(sections, over);

/** A bass on the chorus with two takes, the first one chosen. */
function withBass() {
	const [a, b] = [asset(noise(5, 1)), asset(noise(5, 2))];
	const takes = [take(a.id), take(b.id)];
	const c = clip(0, 8, takes[0], { sectionId: sections[1].id, takes });
	const p = song({ assets: [a, b], tracks: [track([c], { id: 'bass', kind: 'bass' })] });
	return { p, takes, clip: c };
}

/** `ready`: what a sound waits for before it can be read. */
function rig(p: Project, ready: (id: string) => Promise<void> = () => Promise.resolve()) {
	const ctx = new TestContext();
	const host = {
		open: () => Promise.resolve(ctx.asContext),
		use: () => () => {},
		output: () =>
			Promise.resolve({ input: ctx.destination, delay: 0, onGain: null, close: () => {} })
	} as unknown as AudioHost;
	const doc = new StudioDocument();
	const setup = new Setup();
	const view = new View(doc);
	const reader = {
		readSound: (id: string, from: number, frames: number) =>
			ready(id).then(() => sounds.get(id)!.map((c) => c.slice(from, from + frames)))
	};
	const transport = new Transport(doc, setup, view, new Tunes(doc), source, reader, { host });
	doc.showUnsaved(p);
	const play = async (what: Promise<unknown>) => {
		await ctx.run(0.2);
		await what;
	};
	return { ctx, doc, setup, view, transport, play };
}
const loud = (ctx: TestContext, from: number, to = ctx.frame) =>
	ctx.output[0].subarray(from, to).some((x) => Math.abs(x) > 1e-3);

describe('playing', () => {
	it('plays the chords when nothing is made yet, and says where it is', async () => {
		const { ctx, transport, play } = rig(song());
		expect([transport.guided, transport.hasSound, transport.beats]).toEqual([true, false, 24]);
		expect(transport.duration).toBeCloseTo(14.4);
		await play(transport.play());
		expect([transport.state, transport.playing]).toEqual(['playing', true]);
		await ctx.run(5);
		expect(loud(ctx, 0)).toBe(true);
		expect(transport.at).toBeGreaterThan(8);
		expect(transport.seconds).toBeCloseTo(transport.at * 0.6);
		expect(transport.sectionId).toBe(sections[1].id);
		await transport.toggle();
		const { at } = transport;
		expect(transport.playing).toBe(false);
		await ctx.run(1);
		expect(transport.at).toBe(at);
		// stopped already: back to the start
		transport.stop();
		expect(transport.at).toBe(0);
	});

	it('is silent there when the chords are off', async () => {
		const { ctx, setup, transport, play } = rig(song());
		setup.values = { ...setup.values, guide: 'off' };
		await play(transport.play());
		await ctx.run(2);
		expect([transport.guided, loud(ctx, 0)]).toEqual([false, false]);
	});

	it('has one level a frame for everybody who shows it', async () => {
		const { ctx, transport, play } = rig(song());
		vi.stubGlobal('document', { timeline: { currentTime: 0 } });
		const at = (frame: number) =>
			((document.timeline as { currentTime: unknown }).currentTime = frame);
		const read = () => transport.level('guide-chords');
		expect(read().peak).toBe(0);
		await play(transport.play());
		at(1);
		read();
		await ctx.run(1);
		at(2);
		const first = read();
		expect(first.peak).toBeGreaterThan(0.001);
		expect([read(), transport.level('nobody').peak]).toEqual([first, 0]);
		expect(transport.master.peak).toBeGreaterThan(0.001);
		transport.stop();
		at(3);
		expect(read().peak).toBe(0);
	});
});

describe('the loop', () => {
	it('goes over the selected sections, follows another selection, and them when they move', () => {
		const { doc, view, transport } = rig(song());
		transport.setLoop('section');
		expect(transport.loopRange).toEqual({ from: 0, to: 8 });
		view.selectSection(sections[1].id);
		view.selectSection(sections[2].id, { extend: true });
		expect(transport.loopRange).toEqual({ from: 8, to: 24 });
		view.selectSection(sections[2].id);
		doc.edit('section.move', (p) => ({
			...p,
			sections: [sections[2], sections[0], sections[1]]
		}));
		expect(transport.loopRange).toEqual({ from: 0, to: 8 });
		expect(transport.player.range).toEqual({ from: 0, to: 8 });
		doc.edit('section.remove', (p) => ({ ...p, sections: [sections[0]] }));
		expect([transport.loop, transport.player.range]).toEqual(['off', null]);
		transport.setLoop('song');
		expect(transport.loopRange).toEqual({ from: 0, to: 8 });
	});

	it('is left by going somewhere else', () => {
		const { transport } = rig(song());
		transport.setLoop('section');
		transport.seek(4);
		expect(transport.loop).toBe('section');
		transport.seekSection(sections[2].id);
		expect([transport.loop, transport.at]).toEqual(['off', 16]);
	});
});

describe('listening to a take', () => {
	it('plays it in its place from its clip’s start to the end, and changes nothing', async () => {
		const { p, takes } = withBass();
		const { ctx, doc, transport, play } = rig(p);
		transport.seek(3);
		await play(transport.listen({ type: 'take', takeId: takes[1].id, alone: true }));
		expect([transport.isAuditioned(takes[1].id), transport.isAuditioned(takes[0].id)]).toEqual([
			true,
			false
		]);
		expect(transport.at).toBeGreaterThanOrEqual(8);
		const began = ctx.frame;
		await ctx.run(1);
		// it is that take's own samples that come out
		const [heard] = ctx.output;
		const [own] = sounds.get(takes[1].assetId!)!;
		const at = heard.findIndex((x) => Math.abs(x) > 1e-6);
		const from = began - at;
		expect(from).toBeGreaterThan(0);
		const gain = heard[began + 1000] / own[from + 1000];
		for (const i of [1500, 2000, 3000])
			expect(heard[began + i]).toBeCloseTo(own[from + i] * gain, 4);
		await ctx.run(5);
		// over by itself, and back where it was
		expect([transport.playing, transport.audition, transport.at]).toEqual([false, null, 3]);
		expect(doc.project).toBe(p);
	});

	it('plays an instrument made alone in all its sections, as loud as what was there', async () => {
		const flat = (level: number) => [new Float32Array(10 * 48000).map((_, i) => level * (i % 2))];
		const [band, alone] = [asset(flat(0.4)), asset(flat(0.1))];
		const clips = [0, 1].map((i) => {
			const takes = [
				take(band.id, 4.8 * i, { origin: { type: 'split', songId: 'band' } }),
				take(alone.id, 4.8 * i, { origin: { type: 'solo', songId: 'alone' } })
			];
			return clip(0, 8, takes[0], { sectionId: sections[i].id, takes });
		});
		const bare = { request: { abc: null, style: '' }, sections: [] };
		const p = song({
			assets: [band, alone],
			songs: [
				{ id: 'band', ...bare, kind: 'band' },
				{ id: 'alone', ...bare, kind: 'solo' }
			] as unknown as Song[],
			tracks: [track(clips, { id: 'bass', kind: 'bass' })]
		});
		const { ctx, doc, transport, play } = rig(p);
		const update = vi.spyOn(transport.player, 'update');
		const heard = () => update.mock.lastCall![0].tracks.find((t) => t.id === 'bass')!.clips;
		const sectionIds = sections.slice(0, 2).map((s) => s.id);
		await play(transport.listen({ type: 'song', songId: 'alone', sectionIds }));
		expect(heard().map((c) => c.active)).toEqual(clips.map((c) => c.takes[1].id));
		for (const c of heard()) expect(c.gain).toBeCloseTo(12, 0);
		// a section that was not asked for keeps what it has
		await play(transport.listen({ type: 'song', songId: 'alone', sectionIds: [sectionIds[1]] }));
		expect(heard().map((c) => c.active)).toEqual([clips[0].takes[0].id, clips[1].takes[1].id]);
		await ctx.run(6);
		expect([transport.playing, transport.audition]).toEqual([false, null]);
		expect(heard()).toEqual(clips);
		expect(doc.project).toBe(p);
	});

	it('goes from one take to the next, and stops when asked for the same again', async () => {
		const { p, takes } = withBass();
		const { ctx, transport, play } = rig(p);
		transport.seek(3);
		await play(transport.listen({ type: 'take', takeId: takes[1].id, alone: false }));
		await play(transport.listen({ type: 'take', takeId: takes[0].id, alone: false }));
		expect(transport.isAuditioned(takes[0].id)).toBe(true);
		await play(transport.listen({ type: 'take', takeId: takes[0].id, alone: false }));
		await ctx.run(0.1);
		expect([transport.playing, transport.audition, transport.at]).toEqual([false, null, 3]);
	});

	it('gives way to the song when that is played', async () => {
		const { p, takes } = withBass();
		const { ctx, transport, play } = rig(p);
		await play(transport.listen({ type: 'take', takeId: takes[1].id, alone: true }));
		await play(transport.play(0));
		expect([transport.audition, transport.playing]).toEqual([null, true]);
		await ctx.run(5);
		// past the end of the clip it goes on
		expect(transport.at).toBeGreaterThan(8);
	});
});

describe('what is asked for last', () => {
	/** Two parts made alone for the chorus, each heard only once its sound is let go. */
	function slow() {
		const [band, a, b] = [1, 2, 3].map((seed) => asset(noise(5, seed)));
		const takes = [band, a, b].map((of, i) =>
			take(of.id, 0, i ? { origin: { type: 'solo', songId: of.id } } : {})
		);
		const c = clip(0, 8, takes[0], { sectionId: sections[1].id, takes });
		const p = song({ assets: [band, a, b], tracks: [track([c], { id: 'bass', kind: 'bass' })] });
		const waiting = new Map<string, () => void>();
		const all = rig(p, (id) =>
			id === band.id ? Promise.resolve() : new Promise((done) => waiting.set(id, done))
		);
		const { ctx, transport } = all;
		const ask = async (i: number) => {
			const asked = transport.listen({ type: 'take', takeId: takes[i].id, alone: false });
			await ctx.run(0.05);
			return asked;
		};
		const letGo = async (i: number) => {
			waiting.get(takes[i].assetId!)!();
			await ctx.run(0.2);
		};
		const heard = () => takes.findIndex((t) => transport.isAuditioned(t.id));
		return { ...all, ask, letGo, heard };
	}

	it('is the take that is heard, whichever of them is read first', async () => {
		for (const order of [
			[1, 2],
			[2, 1]
		]) {
			const { transport, ask, letGo, heard } = slow();
			transport.seek(3);
			void ask(1);
			void ask(2);
			await vi.advanceTimersByTimeAsync(1);
			for (const i of order) await letGo(i);
			expect([transport.playing, heard()]).toEqual([true, 2]);
			transport.stop();
			await vi.advanceTimersByTimeAsync(1);
			expect([heard(), transport.at]).toEqual([-1, 3]);
		}
	});

	it('is the song, or silence, and no take that comes after it', async () => {
		const { ctx, transport, ask, letGo, heard } = slow();
		void ask(1);
		await ctx.run(0.1);
		// played and stopped again while it was read
		void transport.play(0);
		await ctx.run(0.2);
		void transport.toggle();
		await letGo(1);
		expect([transport.playing, heard()]).toEqual([false, -1]);
		void ask(2);
		await ctx.run(0.1);
		transport.stop();
		await letGo(2);
		expect([transport.playing, heard()]).toEqual([false, -1]);
	});

	it('is a row of chords or a line, but a single chord goes with what is heard', async () => {
		const { ctx, transport, ask, letGo, heard } = slow();
		void ask(1);
		await ctx.run(0.1);
		void transport.previewNotes([{ start: 0, length: 4, pitch: 60, velocity: 1 }], 'line');
		await letGo(1);
		expect([transport.playing, heard(), transport.previewing]).toEqual([false, -1, 'line']);
		void ask(2);
		await ctx.run(0.1);
		void transport.previewChord('C');
		await letGo(2);
		expect([transport.playing, heard()]).toEqual([true, 2]);
	});
});

describe('previews', () => {
	it('light the button that asked, until they are over or another one is', async () => {
		const { ctx, transport, play } = rig(song());
		await play(transport.previewChord('Am', 'first'));
		expect(transport.previewing).toBe('first');
		await play(transport.previewChord('F', 'second'));
		expect(transport.previewing).toBe('second');
		await ctx.run(6);
		expect(transport.previewing).toBe(null);
	});

	it('of a row of chords stop the song, and stop when asked for again', async () => {
		const { transport, play } = rig(song());
		await play(transport.play());
		await play(transport.previewChords(sections[0].chords, 'row'));
		expect([transport.playing, transport.previewing]).toEqual([false, 'row']);
		await transport.previewChords(sections[0].chords, 'row');
		expect(transport.previewing).toBe(null);
		// what is no chord makes no sound
		await transport.previewChord('Hello');
		expect(transport.previewing).toBe(null);
	});
});
