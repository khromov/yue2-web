// The words read aloud while the song plays, wherever nobody sings them yet: a voice of the app's own
// beside its chords (guide.ts). Only the player gets it: the project never does, nor has an export,
// a take or a file any of it. The lines are made in a worker, on one core and never on the GPU, so it
// goes on while a song plays or is made (reading.ts, voice/).

import type { Lang } from '../lyrics/language';
import type { Note, Project } from '../model';
import { voiceFiles, voiceFor, type VoiceId } from '../voice/catalog';
import { linesOf, type PlacedLine } from '../voice/lines';
import type { SoundShelf } from '../voice/order';
import type { Way } from '../voice/types';
import type { StudioDocument } from './document.svelte';
import { missingBytes, type DownloadProgress } from './downloads';
import type { StudioError } from './errors';
import { unsungSections } from './guide';
import { Reading, type ReadingParts } from './reading';
import type { VoiceSettings } from './settings';
import type { Setup } from './setup.svelte';
import type { Transport } from './transport.svelte';
import type { Tunes } from './tunes.svelte';

/** Why there is nothing to read. */
export type Silence =
	/** No section has words. */
	| 'no-words'
	/** All that have are sung already. */
	| 'all-sung'
	/** What is left is in languages without a voice. */
	| 'no-voice';

export interface ReaderParts extends Pick<ReadingParts, 'maker' | 'bring' | 'settle'> {
	doc: StudioDocument;
	setup: Setup;
	tunes: Tunes;
	transport: Transport;
	shelf: SoundShelf;
}

export class ReadAloud {
	/** Of what the first use downloads; null: nothing is. */
	progress = $state.raw<DownloadProgress | null>(null);
	/** The voice is being fetched or made ready. */
	loading = $state(false);
	/** What went wrong with the voice itself; gone with the next try. */
	problem = $state.raw<StudioError | null>(null);
	/** The voices it went wrong with. */
	lost = $state.raw<readonly VoiceId[]>([]);
	/** Bytes that switching it on would download; null: nobody has looked. */
	toCome = $state<number | null>(null);

	private readonly parts: ReaderParts;
	private readonly reading: Reading;

	constructor(parts: ReaderParts) {
		this.parts = parts;
		const { setup, transport } = parts;
		this.reading = new Reading({
			...parts,
			mock: () => setup.mock,
			playhead: () => ({
				beat: transport.beat,
				playing: transport.playing,
				loop: transport.loopRange
			}),
			follow: () => transport.follow(),
			tell: (news) => Object.assign(this, news)
		});
		transport.hearThrough((p) => this.heard(p));
		transport.onBeat = (beat) => this.reading.passing(beat);
	}

	// -------------------------------------------------------------------------------- the switch

	private get settings(): VoiceSettings {
		return this.parts.setup.values.voice;
	}
	get on(): boolean {
		return this.settings.on;
	}
	get way(): Way {
		return this.settings.way;
	}
	/** dB, 0 as it is meant to be. */
	get level(): number {
		return this.settings.level;
	}

	/** What the settings say, once they are read. */
	begin() {
		this.reading.turn(this.on);
		this.parts.transport.follow();
	}

	/** Changes are heard at once, and remembered. */
	set(change: Partial<VoiceSettings>) {
		const { setup, transport } = this.parts;
		const was = this.on;
		setup.set({ voice: { ...this.settings, ...change } });
		if (this.on !== was || this.problem) this.reading.turn(this.on);
		transport.follow();
	}

	/** Whether it is on now. */
	toggle(): boolean {
		this.set({ on: !this.on });
		return this.on;
	}

	retry() {
		this.reading.retry();
	}

	/** Its files are about to be deleted: switched on it would only fetch them again. */
	forget() {
		this.set({ on: false });
		this.reading.forget();
		this.toCome = null;
	}

	/** Another project is opened. */
	leave() {
		this.reading.leave();
	}

	// -------------------------------------------------------------------------------- what it says

	// each only from what it depends on: a fader that moves is no reason to go through the lyrics
	private readonly sections = $derived.by(() => this.parts.doc.project.sections);
	private readonly tempo = $derived.by(() => this.parts.doc.project.tempo);
	private readonly meter = $derived.by(() => this.parts.doc.project.meter);
	private readonly style = $derived.by(() => this.parts.doc.project.style);
	/** Every line there is. */
	private readonly lines: readonly PlacedLine[] = $derived.by(() => {
		const { sections, tempo, meter, style, way } = this;
		const tunes = this.parts.tunes.all.map((tune) => tune.notes);
		return linesOf({ sections, tempo, meter, style }, tunes, way);
	});
	private readonly left = $derived.by(() => {
		const unsung = unsungSections(this.parts.doc.project);
		return this.lines.filter((l) => unsung.has(l.sectionId));
	});

	/** Languages of lines it has no voice for. */
	readonly silentLangs: readonly Lang[] = $derived(
		this.left
			.map((l) => l.lang)
			.filter((lang, i, all) => !voiceFor(lang) && all.indexOf(lang) === i)
	);
	/** Languages whose voice can't be had for now, while that of another goes on; none if all are. */
	readonly withoutLangs: readonly Lang[] = $derived.by(() => {
		const langs = this.left.map((l) => l.lang).filter((lang, i, all) => all.indexOf(lang) === i);
		const lost = (lang: Lang) => this.lost.some((id) => id === voiceFor(lang));
		const spoken = langs.some((lang) => voiceFor(lang) && !lost(lang));
		return spoken ? langs.filter(lost) : [];
	});
	/** null: there is something to read. */
	readonly silence: Silence | null = $derived.by(() => {
		if (this.left.some((l) => voiceFor(l.lang))) return null;
		if (this.left.length) return 'no-voice';
		return this.lines.length ? 'all-sung' : 'no-words';
	});

	/** Looks what switching it on would download. */
	async look(): Promise<void> {
		if (this.parts.setup.mock) return;
		const voices = this.left.map((l) => voiceFor(l.lang)).filter((v) => v !== null);
		const files = voices.filter((v, i) => voices.indexOf(v) === i).flatMap(voiceFiles);
		this.toCome = await missingBytes(files);
	}

	/** What the player gets. */
	private heard(p: Project): Project {
		const { audition } = this.parts.transport;
		// a take by itself is heard by itself
		if (!this.on || (audition?.type === 'take' && audition.alone)) return p;
		return this.reading.read(p, this.lines, this.way, this.level);
	}

	/** A section's tune without what the voice sings of it. */
	withoutSung(sectionId: string, notes: readonly Note[]): readonly Note[] {
		return this.reading.withoutSung(sectionId, notes);
	}
}
