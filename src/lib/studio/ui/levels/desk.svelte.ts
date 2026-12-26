// What the Levels tab knows beside the project, and keeps while another tab is open: how loud
// everything was measured, the levels to compare with, and which quick start was used last.

import type { OnIt, Project, Track } from '../../model';
import { studio, type Studio } from '../../state/studio.svelte';
import { balanceOf, piecesOf, type Piece } from './balance';
import { Loudness } from './loudness.svelte';
import {
	hasLevels,
	levelsOf,
	STARTS,
	startLevels,
	unknownOf,
	whyNoStart,
	withLevels,
	withNews,
	type Levels,
	type NoStart,
	type Start
} from './mix';

/** Which levels "Before" are. */
export type Mark =
	/** As they were when the tab was first opened. */
	| { type: 'opened' }
	/** What the person had set before a quick start. */
	| { type: 'start'; start: Start }
	/** Put down by hand. */
	| { type: 'kept' };

const flat = (level: number) => (t: Track) => ({ ...t, level });

export class Desk {
	readonly loudness: Loudness;
	/** The levels from before are heard and shown. */
	before = $state(false);
	/** What they are of. */
	mark = $state.raw<Mark>({ type: 'opened' });
	private marked = $state.raw<Levels | null>(null);
	/** The quick start that is being worked out. */
	busy = $state<Start | null>(null);
	/** What the quick starts used so far led to. */
	private led = $state.raw<Partial<Record<Start, Levels>>>({});
	/** Every section's own levels are shown instead of one's. */
	allSections = $state(false);

	private readonly studio: Studio;
	private projectId = '';

	constructor(of: Studio) {
		this.studio = of;
		this.loudness = new Loudness(of.source);
	}

	// -------------------------------------------------------------------------------- how loud

	private planned: Pick<Project, 'sections' | 'tempo' | 'meter' | 'assets' | 'tracks'> | null =
		null;
	private planPieces: readonly Piece[] = [];
	/** What plays where. The same array while only faders move. */
	readonly pieces: readonly Piece[] = $derived.by(() => {
		const p = this.studio.project;
		const was = this.planned;
		const same =
			was &&
			(['sections', 'tempo', 'meter', 'assets'] as const).every((k) => was[k] === p[k]) &&
			was.tracks.length === p.tracks.length &&
			was.tracks.every((t, i) => t.id === p.tracks[i].id && t.clips === p.tracks[i].clips);
		this.planned = p;
		if (!same) this.planPieces = piecesOf(p);
		return this.planPieces;
	});

	/** The project as it is shown and heard: with the levels from before, or as it is. */
	readonly shown: Project = $derived.by(() =>
		this.before ? this.asBefore(this.studio.project) : this.studio.project
	);
	readonly balance = $derived.by(() => balanceOf(this.shown, this.pieces, this.loudness.of));

	/** Whether anything of a track plays. */
	sounds = (trackId: string): boolean => this.pieces.some((x) => x.trackId === trackId);

	/** The project is another one: call it in an effect. */
	follow() {
		const p = this.studio.project;
		if (p.id !== this.projectId) {
			this.projectId = p.id;
			this.before = false;
			this.mark = { type: 'opened' };
			this.marked = levelsOf(p);
			this.led = {};
		} else if (this.marked && !this.before) this.marked = withNews(this.marked, p);
		this.loudness.want(this.pieces);
		void this.loudness.findMade(p);
	}

	// -------------------------------------------------------------------------------- before and now

	/** A project with the levels from before: for the page, and for the ears (Levels.svelte). */
	asBefore = (p: Project): Project => (this.marked ? withLevels(p, this.marked) : p);

	/** Whether the levels are others than before: else there is nothing to compare. */
	readonly changed: boolean = $derived.by(
		() => this.marked !== null && !hasLevels(this.studio.project, this.marked)
	);

	/** From here on these are the levels from before. */
	keep() {
		this.before = false;
		this.marked = levelsOf(this.studio.project);
		this.mark = { type: 'kept' };
	}

	/** Back to the levels from before: a step to undo. */
	useBefore(): boolean {
		const { marked } = this;
		this.before = false;
		return marked !== null && this.set((p) => withLevels(p, marked));
	}

	// -------------------------------------------------------------------------------- quick starts

	/** The one whose levels are the present ones, also after an undo; null: they are the person's own. */
	readonly start: Start | null = $derived.by(() => {
		const p = this.studio.project;
		return (
			STARTS.find((start) => {
				const levels = this.led[start];
				// another take since: nobody knows how loud that is beside the others
				return levels && hasLevels(p, levels) && withNews(levels, p) === levels;
			}) ?? null
		);
	});

	whyNot(start: Start): NoStart | null {
		return whyNoStart(this.studio.project, start, this.sounds, this.said);
	}

	said = (trackId: string): OnIt | undefined =>
		this.studio.project.tracks.find((t) => t.id === trackId)?.on;

	/** The recordings that are heard, and those of them of which nobody said what is on them. */
	readonly recordings: readonly Track[] = $derived.by(() =>
		this.studio.project.tracks.filter((t) => t.kind === 'recording' && this.sounds(t.id))
	);
	readonly unknown: readonly Track[] = $derived.by(() =>
		unknownOf(this.studio.project, this.sounds, this.said)
	);

	/** A quick start that is in effect and depends on it is set again. */
	async say(trackId: string, what: OnIt): Promise<void> {
		const { start } = this;
		this.studio.edits.setTrackOn(trackId, what);
		if (start === 'voice' || start === 'instrumental') await this.begin(start);
	}

	/** Sets the desk to it, once all is measured. false: nothing came of it. */
	async begin(start: Start): Promise<boolean> {
		if (this.busy || this.whyNot(start)) return false;
		this.busy = start;
		this.before = false;
		try {
			const { id } = this.studio.project;
			this.loudness.want(this.pieces);
			await this.loudness.ready();
			if (start === 'made') await this.loudness.findMade(this.studio.project);
			const p = this.voiced(start);
			// another song meanwhile, or nothing left to set
			if (p.id !== id || this.whyNot(start)) return false;
			const { tracks } = balanceOf(
				{ ...p, tracks: p.tracks.map(flat(0)) },
				this.pieces,
				this.loudness.of
			);
			const levels = startLevels(
				p,
				start,
				(trackId) => tracks[trackId]?.whole ?? null,
				(clip) => this.loudness.madeGain(p, clip),
				this.said
			);
			// from one quick start to the next, "Before" stays what the person had set
			if (this.start === null) {
				this.marked = levelsOf(this.studio.project);
				this.mark = { type: 'start', start };
			}
			this.set((q) => withLevels(q, levels));
			// as the project has them, held to what a fader can do
			this.led = { ...this.led, [start]: levelsOf(this.studio.project) };
			return true;
		} finally {
			this.busy = null;
		}
	}

	/** The voice comes back to the front after "Instrumental", which was what muted it. */
	private voiced(start: Start): Project {
		const p = this.studio.project;
		if (start !== 'voice' || this.start !== 'instrumental') return p;
		const sings = (t: Track) => t.kind === 'vocals' || this.said(t.id) === 'voice';
		const tracks = p.tracks.map((t) => (sings(t) ? { ...t, mute: false } : t));
		return { ...p, tracks };
	}

	private set(change: (p: Project) => Project): boolean {
		const done = this.studio.edit('mix', change);
		this.studio.edits.end();
		return done;
	}
}

export const desk = new Desk(studio);
