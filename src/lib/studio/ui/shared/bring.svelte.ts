// Files on their way into the song, from whichever tab they were dropped on or picked in: a sound is
// put in at once and a dialog then fits it to the song's time; a MIDI file first asks what becomes
// of its tracks. shared/Arrivals.svelte shows the dialogs. What can't be read is told by the frame.

import type { MidiFile } from '../../audio/midi';
import type { Clip, Project, Take, Track } from '../../model';
import { findTake } from '../../state/edits';
import { studio } from '../../state/studio.svelte';
import { fileKind, kindOfName, withSound, type SoundChoice } from './files';

/** A file's sound that is in the song now, and still to be fitted to it. */
export interface SoundArrival {
	trackId: string;
	clipId: string;
	takeId: string;
	name: string;
	/** Its track was made for it: it goes with it, and may still be of another kind. */
	fresh: boolean;
}

export interface MidiArrival {
	file: MidiFile;
	name: string;
	/** Quarter notes from the song's start; absent: the section that is selected, or the first. */
	at?: number;
	/** The track it was dropped on. */
	trackId?: string | null;
	/** A tune is looked for: the line that is one, and nothing else, is picked to begin with. */
	tune: boolean;
}

/** What came in, and the song it came into. */
export type Arrival = { projectId: string } & (
	{ sound: SoundArrival; midi?: never } | { midi: MidiArrival; sound?: never }
);

/** A copy made of the song has its sounds too. */
const isOf = ({ projectId, sound }: Arrival, p: Project) =>
	projectId === p.id || (!!sound && findTake(p, sound.takeId) !== null);

class Arrivals {
	private list = $state.raw<readonly Arrival[]>([]);
	/** The one whose dialog is shown; the others wait, and those of another song until that is open. */
	readonly first: Arrival | null = $derived(
		this.list.find((arrival) => isOf(arrival, studio.project)) ?? null
	);

	/** Files still being read, and those dealt with since the first of these came. */
	private coming = $state(0);
	private over = $state(0);
	/** How the rest of them is fitted, once the person has said "the same for the others". */
	private same: { projectId: string; choice: SoundChoice } | null = null;

	/** Which of the files that came together the dialog is about: "2 of 8". */
	readonly count: { n: number; of: number } = $derived.by(() => {
		const here = this.list.filter((arrival) => isOf(arrival, studio.project)).length;
		return { n: this.over + 1, of: this.over + here + this.coming };
	});

	/** So many files are on their way in. */
	expect(files: number) {
		this.coming += files;
	}
	/** One of them is there, or could not be read. */
	came(arrival: Arrival | null) {
		this.coming = Math.max(0, this.coming - 1);
		if (arrival?.sound && this.fitted(arrival.projectId, arrival.sound)) this.over++;
		else if (arrival) this.add(arrival);
		this.rest();
	}
	add(arrival: Arrival) {
		this.list = [...this.list, arrival];
	}
	done(arrival: Arrival) {
		this.list = this.list.filter((other) => other !== arrival);
		this.over++;
		this.rest();
	}

	/**
	 * What was chosen for one file for all the others too, also for those still being read. Each stays
	 * the kind of stem its name says.
	 */
	forAll(choice: SoundChoice, but: SoundArrival) {
		const { id: projectId } = studio.project;
		this.same = { projectId, choice };
		for (const arrival of this.list) {
			const { sound } = arrival;
			if (!sound || sound === but || !isOf(arrival, studio.project)) continue;
			if (this.fitted(projectId, sound)) this.done(arrival);
		}
		this.rest();
	}

	private fitted(projectId: string, sound: SoundArrival): boolean {
		const { same } = this;
		const found = findTake(studio.project, sound.takeId);
		if (!same || !found || projectId !== same.projectId || studio.project.id !== projectId)
			return false;
		const choice = { ...same.choice, kind: found.track.kind };
		studio.edit('take.fit', (p) => withSound(p, sound, choice));
		return true;
	}
	/** All are dealt with: the next ones are counted, and asked about, anew. */
	private rest() {
		if (this.coming || this.first) return;
		this.over = 0;
		this.same = null;
	}
}
export const arrivals = new Arrivals();

export interface Place {
	/** Quarter notes; else the bar line where the song stands. */
	at?: number;
	trackId?: string | null;
}

/** Takes files in, one after the other; the sounds that are in the song now. */
export async function bring(files: Iterable<File>, to: Place = {}): Promise<SoundArrival[]> {
	// all are asked for at once: the intake reads them in this order, before what is dropped later
	const list = Array.from(files);
	arrivals.expect(list.length);
	const all = await Promise.all(list.map((file) => take(file, to)));
	return all.filter((sound) => sound !== null);
}

async function take(file: File, to: Place): Promise<SoundArrival | null> {
	let arrival: Arrival | null = null;
	try {
		arrival = await read(file, to);
	} finally {
		arrivals.came(arrival);
	}
	return arrival?.sound ?? null;
}

async function read(file: File, to: Place): Promise<Arrival | null> {
	const { intake, project } = studio;
	const projectId = project.id;
	if (fileKind(file) === 'midi') {
		const midi = await intake.readMidi(file);
		return midi && { projectId, midi: { ...to, file: midi, name: file.name, tune: false } };
	}
	// what isn't known is tried as sound: the browser may read it, and says so if not
	const kind = kindOfName(file.name);
	const made = await intake.importSound(file, { ...to, kind });
	if (!made) return null;
	return { projectId, sound: { ...made, name: file.name, fresh: !to.trackId } };
}

/** A MIDI file for a section's tune: its one line, or the one that is picked. */
export async function bringTune(file: File, at: number): Promise<void> {
	const { id: projectId } = studio.project;
	const midi = await studio.intake.readMidi(file);
	if (!midi) return;
	if (midi.tracks.length > 1)
		arrivals.add({ projectId, midi: { file: midi, name: file.name, at, tune: true } });
	else studio.intake.importMidi(midi, [{ track: 0, to: 'tune' }], at);
}

/** A file that came in before, to be fitted another way. */
export function fitAgain(track: Track, clip: Clip, take: Take) {
	const name = take.origin.type === 'import' ? take.origin.name : '';
	const [trackId, clipId, takeId] = [track.id, clip.id, take.id];
	const sound = { trackId, clipId, takeId, name, fresh: false };
	arrivals.add({ projectId: studio.project.id, sound });
}
