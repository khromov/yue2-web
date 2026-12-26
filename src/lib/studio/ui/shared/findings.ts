// How a take came out, for whoever chooses among several: what of it was measured when it was made,
// and what there is to see of it in the project.

import { commonTexts } from '../../i18n/common';
import { isLine } from '../../make/heard';
import { runsAway, SURE } from '../../make/run';
import { driftOf } from '../../make/solo';
import { songOf } from '../../make/songs';
import { staleReasons } from '../../make/stale';
import { takeBeats } from '../../make/takes';
import type { Clip, Project, Take, Track } from '../../model';

/**
 * How a take came out, the worst first, then what is good about it.
 *
 *   ends-early    it has less sound than its clip wants
 *   many-others, some-others, clean   what else sounds in an instrument made alone
 *   other-notes, its-notes            whether it plays the line it was given
 *   drifts        off the tempo by more than can be stretched unheard
 *   slips         a section made again that gets out of time by its end
 *   unsure        nobody could tell where its beats are: it may be off the grid
 *   older         made for another version of the section
 */
export type Finding =
	| 'ends-early'
	| 'many-others'
	| 'some-others'
	| 'other-notes'
	| 'drifts'
	| 'slips'
	| 'unsure'
	| 'older'
	| 'clean'
	| 'its-notes';

/** What the splitter takes for the instrument: from here on it counts as clean (make/solo.ts). */
const CLEAN = 0.8;
/** Below this there is as much of something else. */
const HALF = 0.55;
/** More than this off the tempo is heard. */
const DRIFT = 0.01;
/** Quarter notes that may be missing at the end: the last chord dies away. */
const SHORT = 1;

export const GOOD: ReadonlySet<Finding> = new Set(['clean', 'its-notes']);

export function findingsOf(p: Project, track: Track, clip: Clip, take: Take): Finding[] {
	const out: Finding[] = [];
	const { type } = take.origin;
	const made = type === 'split' || type === 'solo';
	const song = songOf(p.songs, take);
	const { share, heard } = song?.outcome ?? { share: null, heard: null };
	if (made && takeBeats(p, clip, take) < clip.length - SHORT) out.push('ends-early');
	if (share !== null && share < CLEAN) out.push(share < HALF ? 'many-others' : 'some-others');
	const line = heard === null ? null : isLine(heard);
	if (line !== null && line < 0.35) out.push('other-notes');
	if (type === 'solo' && song && driftOf(song, p.tempo) > DRIFT) out.push('drifts');
	if (song && runsAway(song.outcome)) out.push('slips');
	// a line that is heard where the beats were taken to be says that they are right
	if (made && take.fit && take.fit.confidence < SURE && !(line !== null && line > 0.65))
		out.push('unsure');
	if (staleReasons(p, track, { ...clip, active: take.id }).length) out.push('older');
	if (share !== null && share >= CLEAN) out.push('clean');
	if (line !== null && line > 0.65) out.push('its-notes');
	return out;
}

export const findingText = (finding: Finding): string => commonTexts.t(`finding.${finding}`);
