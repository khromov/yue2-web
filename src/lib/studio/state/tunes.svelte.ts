// What is sung in each section, for every tab that shows it and for the player while nothing is made
// yet: the person's own tune, the one the voice that is heard there was given, or the guide a voice
// would be given (make/tunes.ts).

import { heardTune, needsTune, type TuneChoice } from '../make/tunes';
import type { Note } from '../model';
import { guideTunes } from '../theory/tune';
import type { StudioDocument } from './document.svelte';

/** own: written, recorded or kept by the person; sung: of a song that is made; guide: of none yet. */
export type TuneFrom = 'own' | 'sung' | 'guide';

export interface SectionTune {
	/** In quarter notes from the section's start; none: nothing is sung in it. */
	notes: readonly Note[];
	from: TuneFrom | null;
}

export class Tunes {
	/** What new takes sing where nobody wrote a tune: chosen beside the keys that make them. */
	choice = $state<TuneChoice>('new');
	/** Of the guides: another number, another tune. */
	private seed = $state(1);

	/** Another guide was asked for: nothing of the project has changed, but what is heard has. */
	onAnother: () => void = () => {};

	constructor(private readonly doc: StudioDocument) {}

	// each only from what it depends on: a tune is read out of a song's score and a guide is
	// composed, and a fader that moves is no reason to
	private readonly sections = $derived.by(() => this.doc.project.sections);
	private readonly tracks = $derived.by(() => this.doc.project.tracks);
	private readonly songs = $derived.by(() => this.doc.project.songs);
	private readonly tempo = $derived.by(() => this.doc.project.tempo);
	private readonly meter = $derived.by(() => this.doc.project.meter);
	private readonly key = $derived.by(() => this.doc.project.key);
	private readonly style = $derived.by(() => this.doc.project.style);
	/** Which voices play: another fader or name is another track, and no other tune. */
	private readonly singing = $derived.by(() =>
		this.tracks
			.filter((t) => t.kind === 'vocals')
			.flatMap((t) => t.clips.map((c) => `${c.sectionId} ${c.start} ${c.active}`))
			.join()
	);

	private readonly sung = $derived.by(() => {
		void [this.songs, this.meter, this.tempo, this.singing];
		return this.sections.map((s) =>
			needsTune(s) && this.songs.length ? heardTune(this.doc.project, s.id) : null
		);
	});
	private readonly guides = $derived.by(() => {
		const { sections, tempo, meter, key, style } = this;
		return guideTunes({ sections, tempo, meter, key, style }, this.seed);
	});

	/** Another guide for a section, and with it for the others: they share a tune. */
	another(sectionId: string) {
		const at = this.sections.findIndex((s) => s.id === sectionId);
		const text = () => JSON.stringify(this.guides[at]?.map((n) => [n.start, n.length, n.pitch]));
		const now = text();
		// a short line has not so many tunes, and two numbers may give the same one
		for (let i = 0; i < 20 && text() === now; i++) this.seed++;
		this.onAnother();
	}

	/** For each section, in order. */
	readonly all: readonly SectionTune[] = $derived.by(() =>
		this.sections.map((s, i): SectionTune => {
			if (s.melody.length) return { notes: s.melody, from: 'own' };
			const sung = this.sung[i];
			if (sung) return { notes: sung.notes, from: 'sung' };
			const guide = this.guides[i] ?? [];
			return { notes: guide, from: guide.length ? 'guide' : null };
		})
	);
}
