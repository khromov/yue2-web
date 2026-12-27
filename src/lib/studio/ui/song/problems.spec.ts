import { expect, it } from 'vitest';
import { measureLyrics } from '../../lyrics/meter';
import type { Project } from '../../model';
import { starterProject } from '../../state/starter';
import { checkSections } from '../../theory/check';
import { mattersOf } from './problems';

const look = (p: Project) => mattersOf(p, checkSections(p), measureLyrics(p));

it('has nothing to say of the starter song', () => {
	expect(look(starterProject())).toEqual([]);
});

it('names what will be lost or taken for something else, and where', () => {
	const p = starterProject();
	const note = { start: 40, length: 1, pitch: 60, velocity: 1 };
	p.tempo = 230;
	p.sections[1] = {
		...p.sections[1],
		chords: [
			{ chord: 'C9', beats: 4 },
			{ chord: 'xyz', beats: 28 }
		],
		melody: [note, { ...note, start: 41 }]
	};
	const found = look(p);
	expect(found.map((m) => [m.section, m.serious])).toEqual([
		[null, false],
		[1, true],
		[1, true],
		[1, false]
	]);
	expect(found[1].text).toContain('Verse 1');
	expect(found[1].text).toContain('C7');
	expect(found[2].text).toContain('xyz');
});

it('says when nobody has said how it should sound', () => {
	const found = look({ ...starterProject(), style: ' ' });
	expect(found).toMatchObject([{ section: null, field: 'style', serious: false }]);
});

it('counts words there is no time for, once a section', () => {
	const p = starterProject();
	p.sections[1] = { ...p.sections[1], lyrics: `${p.sections[1].lyrics}\n`.repeat(5) };
	const found = look(p);
	expect(found).toHaveLength(1);
	expect(found[0]).toMatchObject({ section: 1, beat: null, serious: false });
});
