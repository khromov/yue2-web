import { expect, it } from 'vitest';
import type { Project } from '../model';
import { StudioDocument } from './document.svelte';
import { starterProject } from './starter';
import { Tunes } from './tunes.svelte';

function open(p: Project = starterProject()) {
	const doc = new StudioDocument();
	doc.showUnsaved(p);
	return { doc, tunes: new Tunes(doc) };
}
const pitches = (tunes: Tunes, i: number) => tunes.all[i].notes.map((n) => n.pitch).join(' ');

it('has a guide where words are sung, and nothing where none are', () => {
	const { doc, tunes } = open();
	const sung = doc.project.sections.map((s) => s.lyrics !== '');
	expect(sung).toContain(false);
	expect(tunes.all.map((tune) => tune.from)).toEqual(sung.map((is) => (is ? 'guide' : null)));
	expect(tunes.all.map((tune) => tune.notes.length > 0)).toEqual(sung);
});

it('has the person’s own before any other, once there is one', () => {
	const { doc, tunes } = open();
	const i = doc.project.sections.findIndex((s) => s.lyrics);
	const { notes } = tunes.all[i];
	doc.edit('tune', (p) => ({
		...p,
		sections: p.sections.map((s, k) => (k === i ? { ...s, melody: notes.slice(0, 3) } : s))
	}));
	expect(tunes.all[i]).toEqual({ notes: notes.slice(0, 3), from: 'own' });
});

it('always gives another one when it is asked for another one', () => {
	const { doc, tunes } = open();
	const i = doc.project.sections.findIndex((s) => s.lyrics);
	const { id } = doc.project.sections[i];
	for (let n = 0; n < 40; n++) {
		const before = pitches(tunes, i) + tunes.all[i].notes.map((x) => x.start).join(' ');
		tunes.another(id);
		expect(pitches(tunes, i) + tunes.all[i].notes.map((x) => x.start).join(' ')).not.toBe(before);
	}
});
