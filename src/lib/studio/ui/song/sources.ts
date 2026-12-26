// Where a section's tune can come from beside the person's hand: what lies on the tracks over it and
// has notes, or is a sound in which notes can be found.

import { clipStart, sectionStarts, type Project, type StemKind, type Take } from '../../model';
import { SAME } from '../../theory/spans';

export interface TuneSource {
	takeId: string;
	kind: StemKind;
	/** Of its track; '' is that of its kind. */
	track: string;
	/** A file's name, or ''. */
	name: string;
	/** null: a sound nobody has looked for notes in yet. */
	notes: number | null;
}

/** What the model made has its tune in the score already, and drums have none. */
const isOwn = (t: Take, kind: StemKind) =>
	kind !== 'drums' &&
	(t.origin.type === 'recording' || t.origin.type === 'import' || t.origin.type === 'midi');

/** The takes over a section a tune can be taken from; those that play first. */
export function tuneSources(p: Project, sectionId: string): TuneSource[] {
	const i = p.sections.findIndex((s) => s.id === sectionId);
	if (i < 0) return [];
	const starts = sectionStarts(p);
	const [from, to] = [starts[i], starts[i + 1]];
	const found = p.tracks.flatMap((track) =>
		track.clips.flatMap((clip) => {
			const at = clipStart(p, clip);
			if (at === null || at >= to - SAME || at + clip.length <= from + SAME) return [];
			return clip.takes
				.filter((t) => isOwn(t, track.kind))
				.map((take) => ({ take, track, plays: take.id === clip.active }));
		})
	);
	return found
		.sort((a, b) => Number(b.plays) - Number(a.plays) || b.take.createdAt - a.take.createdAt)
		.map(({ take, track }) => ({
			takeId: take.id,
			kind: track.kind,
			track: track.name,
			name: 'name' in take.origin ? take.origin.name : '',
			notes: take.notes.length || (take.assetId === null ? 0 : null)
		}))
		.filter((s) => s.notes !== 0);
}
