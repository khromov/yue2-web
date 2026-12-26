import { expect, it } from 'vitest';
import { secondsPerBeat, sectionStarts } from '../model';
import { measureLyrics } from '../lyrics/meter';
import { bandJobs } from '../make/band';
import { SELECTION } from '../make/test-tools';
import { validateMusicJob } from '../../yue2/edit-request';
import { checkSections } from '../theory/check';
import { emptyProject, starterProject } from './starter';

it('is a song with nothing to correct in it', () => {
	const p = starterProject();
	expect(checkSections(p)).toEqual([]);
	const { sections } = measureLyrics(p);
	const sung = sections.filter((s) => s.fit);
	expect(sung.length).toBe(4);
	expect(sung.map((s) => s.fit!.code)).toEqual(sung.map(() => 'fits'));
	expect(sung.flatMap((s) => s.lines.map((l) => l.code))).toEqual(
		Array.from({ length: 16 }, () => 'fits')
	);
	const seconds = sectionStarts(p).at(-1)! * secondsPerBeat(p.tempo);
	expect(seconds).toBeGreaterThan(75);
	expect(seconds).toBeLessThan(100);
});

it('can be made as it is, and so can an empty one', () => {
	for (const p of [starterProject(), emptyProject()]) {
		const [job] = bandJobs(p, SELECTION);
		expect(validateMusicJob(job.music)).toBe(null);
	}
});

it('is another one every time', () => {
	const ids = [starterProject(), starterProject()].flatMap((p) => [
		p.id,
		...p.sections.map((s) => s.id)
	]);
	expect(new Set(ids).size).toBe(ids.length);
});
