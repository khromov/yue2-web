import { beforeAll, expect, it } from 'vitest';
import { bandJobs } from '../../make/band';
import { planRedo, redoJobs } from '../../make/redo';
import { soloJobs } from '../../make/solo';
import { ownBehind, renewable, sectionStates, staleClips } from '../../make/stale';
import { chooseTake, placeMade, soloStyle } from '../../make/takes';
import { makeAll, makeSolos } from '../../make/test-make';
import { SELECTION, testSection, testSong, testTools } from '../../make/test-tools';
import type { ChordSpan, Project } from '../../model';
import { acceptTake, behindOf, goOf } from './go';

const tools = testTools();
/** Verse and chorus with a band; in the verse a voice made alone was chosen. */
let own: Project;
beforeAll(async () => {
	const p = testSong([testSection('verse', 2), testSection('chorus', 2)]);
	const [made] = await makeAll(tools, bandJobs(p, SELECTION));
	const band = placeMade(p, made);
	const jobs = soloJobs(band, SELECTION, {
		run: { first: 0, last: 0 },
		kind: 'vocals',
		style: soloStyle('vocals', band.style)
	});
	const [voice] = await makeSolos(tools, jobs, { check: false });
	own = placeMade(band, voice, { use: true });
});

const withChords = (p: Project, chords: ChordSpan[]): Project => ({
	...p,
	sections: p.sections.map((s, i) => (i === 0 ? { ...s, chords } : s))
});
const verse = { first: 0, last: 0 };

/** The verse with other chords, and the band made again for them. */
async function madeAgain(chord = 'Bb'): Promise<Project> {
	const p = withChords(own, [{ chord, beats: 8 }]);
	expect(goOf(p, [verse])).toMatchObject({ what: 'changed', sections: 1 });
	expect(ownBehind(p, 0)).toEqual([]);
	// the key is about the section: nothing to say of the voice yet
	expect(behindOf(p, goOf(p, [verse]))).toEqual([]);
	const answer = planRedo(p, verse);
	if (!('plan' in answer)) throw new Error('not in place');
	const [made] = await makeAll(tools, redoJobs(p, answer.plan));
	return placeMade(p, made, { use: true });
}

it('does not offer to make a section again for a voice it would leave as it is', async () => {
	const p = await madeAgain();
	// still out of date, but the band isn't
	expect(sectionStates(p)[0].reasons).toEqual(['chords']);
	expect(renewable(p, [verse])).toEqual([]);
	expect(ownBehind(p, 0).map((t) => t.kind)).toEqual(['vocals']);
	const go = goOf(p, [verse]);
	expect(go).toEqual({ what: 'again', run: null });
	const [voice, ...others] = behindOf(p, go);
	expect(others).toEqual([]);
	expect(voice).toMatchObject({ index: 0, reasons: ['chords'], track: { kind: 'vocals' } });

	// what came with the band suits it, and then nothing is left to say
	expect(voice.fresh?.origin).toMatchObject({ type: 'split', songId: p.songs.at(-1)!.id });
	const used = chooseTake(p, voice.clip.id, voice.fresh!.id);
	expect(staleClips(used)).toEqual([]);
	expect(behindOf(used, go)).toEqual([]);
});

it('keeps the voice for the section as it is now, not for what comes after', async () => {
	const p = await madeAgain();
	const [voice] = behindOf(p, goOf(p, [verse]));
	const kept = acceptTake(p, voice.clip.id);
	expect(staleClips(kept)).toEqual([]);
	expect(kept.tracks.flatMap((t) => t.clips).find((c) => c.id === voice.clip.id)!.active).toBe(
		voice.take.id
	);
	const later = withChords(kept, [{ chord: 'Eb', beats: 8 }]);
	expect(staleClips(later).map((c) => c.clipId)).toContain(voice.clip.id);
});

it('keeps it too where the words for its own track have changed', () => {
	const p: Project = {
		...own,
		tracks: own.tracks.map((t) => (t.kind === 'vocals' ? { ...t, style: 'solo male choir' } : t))
	};
	const [voice] = behindOf(p, { what: 'again', run: null });
	expect(voice.reasons).toEqual(['style']);
	expect(staleClips(acceptTake(p, voice.clip.id))).toEqual([]);
});
