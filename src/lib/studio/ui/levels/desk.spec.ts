import { afterEach, describe, expect, it, vi } from 'vitest';
import { studioTab, until } from '../../state/test-rig';
import { TestStorage } from '../../store/test-storage';

afterEach(() => vi.unstubAllGlobals());

/** A song that is made and split, on the desk. */
async function madeSong() {
	const tab = await studioTab(new TestStorage(), { short: true });
	const { studio } = tab;
	const { Desk } = await import('./desk.svelte');
	const desk = new Desk(studio);
	desk.follow();
	// how loud the stand-in plays goes by the seed, and some are next to silence
	studio.setup.set({ seed: 1234 });
	studio.queue.makeSong({ takes: 1 });
	await until('the song is made', () => !studio.queue.busy);
	desk.follow();
	await desk.loudness.ready();
	return { studio, desk };
}

describe('the desk', () => {
	it('measures every stem in every section it plays in', async () => {
		const { studio, desk } = await madeSong();
		const { tracks, mix } = desk.balance;
		expect(Object.keys(tracks)).toEqual(studio.project.tracks.map((t) => t.id));
		expect(studio.project.tracks.length).toBeGreaterThan(2);
		expect(typeof mix.whole).toBe('number');
		expect(Object.keys(mix.sections)).toEqual(studio.project.sections.map((s) => s.id));
		// a fader measures nothing again
		const { pieces } = desk;
		studio.edits.setLevel(studio.project.tracks[0].id, -6);
		expect(desk.pieces).toBe(pieces);
	});

	it('compares with how it was before, without changing the song', async () => {
		const { studio, desk } = await madeSong();
		const [{ id }] = studio.project.tracks;
		// what was made after the desk was first seen counts as before, too
		expect(desk.changed).toBe(false);
		studio.edits.setLevel(id, -12);
		expect(desk.changed).toBe(true);
		desk.before = true;
		expect(desk.shown.tracks[0].level).toBe(0);
		expect(studio.project.tracks[0].level).toBe(-12);
		desk.useBefore();
		expect([desk.before, desk.changed, studio.project.tracks[0].level]).toEqual([false, false, 0]);
		studio.undo();
		expect(studio.project.tracks[0].level).toBe(-12);
		desk.keep();
		expect([desk.changed, desk.mark.type]).toEqual([false, 'kept']);
	});

	it('knows which quick start is on, and what was before the first of them', async () => {
		const { studio, desk } = await madeSong();
		const levels = () => studio.project.tracks.map((t) => t.level);
		studio.edits.setLevel(studio.project.tracks[1].id, -20);
		const own = levels();
		expect(await desk.begin('even')).toBe(true);
		expect([desk.start, desk.mark]).toEqual(['even', { type: 'start', start: 'even' }]);
		await desk.begin('instrumental');
		expect(desk.start).toBe('instrumental');
		expect(studio.project.tracks[0]).toMatchObject({ kind: 'vocals', mute: true });
		// it was the quick start that muted it
		await desk.begin('voice');
		expect([desk.start, studio.project.tracks[0].mute]).toEqual(['voice', false]);
		// each is one step
		studio.undo();
		expect(desk.start).toBe('instrumental');
		studio.undo();
		studio.undo();
		expect([desk.start, levels()]).toEqual([null, own]);
		studio.redo();
		desk.before = true;
		expect(desk.shown.tracks.map((t) => t.level)).toEqual(own);
	});

	it('brings the vocals back after an instrumental, though a recording could be the voice', async () => {
		const { studio, desk } = await madeSong();
		studio.edit('import', (p) => {
			const drums = p.tracks.find((t) => t.kind === 'drums')!;
			const clips = drums.clips.map((c) => ({ ...c, id: `recorded ${c.id}` }));
			return { ...p, tracks: [...p.tracks, { ...drums, id: 'mic', kind: 'recording', clips }] };
		});
		desk.follow();
		const muted = () => studio.project.tracks.filter((t) => t.mute).map((t) => t.kind);
		await desk.begin('instrumental');
		expect(muted()).toEqual(['vocals']);
		await desk.begin('voice');
		expect([desk.start, muted()]).toEqual(['voice', []]);
		// muted by the person, it stays so: the recording is there in its place
		studio.edits.setMute(studio.project.tracks[0].id, true);
		await desk.begin('voice');
		expect(muted()).toEqual(['vocals']);
	});

	it('has nothing to start from without a sound', async () => {
		const { studio } = await studioTab(new TestStorage());
		const { Desk } = await import('./desk.svelte');
		const desk = new Desk(studio);
		desk.follow();
		expect(desk.whyNot('even')).toBe('no-sound');
		expect(await desk.begin('even')).toBe(false);
		expect(studio.undoLabel).toBeNull();
	});
});
