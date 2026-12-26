// What is in the headphones while the Record tab is shown, and whichever tab is shown while something
// is recorded: a mix of the singer's own, with the tune to sing.

import type { Project } from '../model';
import type { StudioDocument } from './document.svelte';
import { GUIDE, inHeadphones, isHeard, withNotes, type Hearing, type OwnLevel } from './headphones';
import type { Intake } from './intake.svelte';
import type { ReadAloud } from './reader.svelte';
import { VOICE_TRACK } from './reading';
import type { Transport } from './transport.svelte';
import type { Tunes } from './tunes.svelte';

/** dB of the tune to sing, beside a band. */
const TUNE_LEVEL = -6;

export interface HeadphonesParts {
	doc: StudioDocument;
	transport: Transport;
	intake: Intake;
	tunes: Tunes;
	reader: ReadAloud;
}

export class Headphones {
	private readonly parts: HeadphonesParts;
	private shown = false;
	/** By track, and the guide's under GUIDE. As long as the project is open. */
	private own = $state.raw<Readonly<Record<string, OwnLevel>>>({});
	/** null: nobody has said. */
	private wantsTune = $state<boolean | null>(null);
	private tuneLevel = $state(TUNE_LEVEL);
	/** What is heard of the take whose notes are shown. */
	hearing = $state<Hearing>('sound');
	private notesOf: string | null = null;

	constructor(parts: HeadphonesParts) {
		this.parts = parts;
		parts.transport.hearThrough((p) => this.heard(p));
	}

	/** Until the function it gives is called. */
	show(): () => void {
		const { transport } = this.parts;
		this.shown = true;
		transport.follow();
		return () => {
			this.shown = false;
			this.notesOf = null;
			transport.follow();
		};
	}

	private heard(p: Project): Project {
		const { transport, intake } = this.parts;
		const { audition } = transport;
		if (audition) {
			const own = audition.type === 'take' && audition.takeId === this.notesOf;
			return own ? withNotes(p, audition.takeId, this.hearing) : p;
		}
		const live = intake.recording === 'recording';
		if (!this.shown && !live) return p;
		return inHeadphones(p, {
			own: this.own,
			silent: live ? intake.onto : null,
			tune: this.tuneOn ? this.tune() : null,
			tuneLevel: this.tuneLevel
		});
	}

	/** Asked for, it plays; before that it gives way to the voice that sings it. */
	private tune() {
		const { doc, tunes, reader } = this.parts;
		return tunes.all.map(({ notes }, i) =>
			this.wantsTune ? notes : reader.withoutSung(doc.project.sections[i].id, notes)
		);
	}

	// -------------------------------------------------------------------------------- the mixer

	private track(id: string) {
		return this.parts.doc.project.tracks.find((t) => t.id === id);
	}

	isOn(id: string): boolean {
		const track = this.track(id);
		return this.own[id]?.on ?? (track ? isHeard(this.parts.doc.project, track) : true);
	}

	/** dB; of the guide: more or less than usual. */
	levelOf(id: string): number {
		const own = this.own[id]?.level;
		if (id === VOICE_TRACK) return own ?? this.parts.reader.level;
		return own ?? this.track(id)?.level ?? 0;
	}

	set(id: string, change: OwnLevel) {
		this.own = { ...this.own, [id]: { ...this.own[id], ...change } };
		this.parts.transport.follow();
	}

	/** The tune to sing, on an instrument. Until somebody says so it is heard before there is a band. */
	get tuneOn(): boolean {
		return this.wantsTune ?? !this.parts.transport.hasSound;
	}
	set tuneOn(on: boolean) {
		this.wantsTune = on;
		this.parts.transport.follow();
	}

	/** dB */
	get tuneDb(): number {
		return this.tuneLevel;
	}
	set tuneDb(db: number) {
		this.tuneLevel = db;
		this.parts.transport.follow();
	}

	get changed(): boolean {
		return Object.keys(this.own).length > 0 || this.tuneLevel !== TUNE_LEVEL;
	}

	/** As the song has it again. */
	reset() {
		this.own = {};
		this.tuneLevel = TUNE_LEVEL;
		this.parts.transport.follow();
	}

	/** Another project is open: it has a mix of its own to begin with. */
	clear() {
		this.wantsTune = null;
		this.notesOf = null;
		this.reset();
	}

	/** Which take's notes `hearing` is about; null: none. */
	about(takeId: string | null, hearing: Hearing = this.hearing) {
		this.notesOf = takeId;
		this.hearing = hearing;
		this.parts.transport.follow();
	}
}

export { GUIDE };
