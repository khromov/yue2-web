import { expect, it } from 'vitest';

it('can be imported and shown where there is no browser, and asks for nothing by being', async () => {
	expect(typeof localStorage === 'undefined' || typeof document === 'undefined').toBe(true);
	const { studio } = await import('./studio.svelte');
	expect([studio.status, studio.ready, studio.canEdit, studio.project.id]).toEqual([
		'idle',
		false,
		false,
		''
	]);
	expect([
		studio.starts,
		studio.sectionStates,
		studio.pending,
		studio.scoreProblems.length
	]).toEqual([[0], [], [], 1]);
	expect(studio.lyrics.sections).toEqual([]);
	expect([studio.transport.at, studio.transport.beats, studio.transport.sectionId]).toEqual([
		0,
		0,
		null
	]);
	expect([studio.view.tab, studio.view.run, studio.view.clip]).toEqual(['song', null, null]);
	expect([studio.queue.jobs, studio.queue.busy, studio.intake.recording]).toEqual([
		[],
		false,
		'closed'
	]);
	expect(studio.queue.whyNot(studio.queue.songOrder())).toBe('opening');
	expect([studio.setup.place, studio.setup.selection.engine]).toEqual(['browser', 'webgpu-gguf']);
	expect([studio.edits.setTempo(90), studio.undo(), studio.makePending()]).toEqual([
		false,
		false,
		[]
	]);
});
