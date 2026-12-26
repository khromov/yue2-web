import { expect, it } from 'vitest';
import type { HeardNote } from '../analysis/notes';
import type { Fit } from '../model';
import { asset, clip, take, track } from '../audio/test-project';
import { linesOf } from '../make/solo';
import { testSection, testSong } from '../make/test-tools';
import { setNotes } from './edits';
import { onTheGrid, stretchOf } from './hearing';

/** Heard at beats of the song, by a singer who is a little late, in a stretch from `from` s on. */
const sung = (beats: number[], at: (beat: number) => number, from: number): HeardNote[] =>
	beats.map((beat) => ({
		start: at(beat) + 0.03 - from,
		end: at(beat + 0.9) - from,
		pitch: 60,
		cents: 0,
		velocity: 0.8,
		confidence: 0.9
	}));

it.each<[string, Fit | null]>([
	['a recording', null],
	['a sound in a time of its own', { offset: 0.7, rate: 1.1, confidence: 1 }]
])('writes %s down where it was sung, for whatever is made from it', (_what, fit) => {
	const sound = asset([new Float32Array(48000 * 30)]);
	const sections = [testSection('verse', 4), testSection('chorus', 4)];
	// it begins in bar 2 of the chorus, 2.4 s into its sound
	const t = take(sound.id, 2.4, { fit });
	const c = clip(4, 12, t, { sectionId: sections[1].id });
	const p = testSong(sections, {
		key: 'C',
		assets: [sound],
		tracks: [track([c], { id: 'voice' })]
	});
	const { offset, rate } = fit ?? { offset: 0, rate: 1 };
	const at = (beat: number) => offset + (2.4 + (beat - 20) * 0.6) * rate;
	const { from, to } = stretchOf(p, c, t);
	expect([from, to]).toEqual([expect.closeTo(at(20) - 0.5, 9), expect.closeTo(at(32) + 0.5, 9)]);

	const notes = onTheGrid(p, c, t, sung([19, 20, 22, 23.5, 31], at, from), from);
	// beat 19 is before the clip: nobody hears it
	expect(notes.length).toBe(4);
	const lines = linesOf(setNotes(p, t.id, notes), 'voice', { first: 1, last: 1 });
	expect(lines[0].map((n) => n.start)).toEqual(
		[4, 6, 7.5, 15].map((b) => expect.closeTo(b, 6) as number)
	);
});
