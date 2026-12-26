// How the Stems tab is looked at: which part of the song, how high the lanes are, what is opened and
// what is held by the pointer. It outlives the tab: whoever comes back finds it as it was.

import { SvelteMap } from 'svelte/reactivity';
import type { Density } from '../../theory/lines';
import {
	following,
	held,
	opening,
	panned,
	whole,
	withShown,
	xOf,
	zoomed,
	type TimeView
} from './time-view';

/** A clip while the pointer moves it or one of its ends: the project changes when it is let go. */
export interface Held {
	clipId: string;
	what: 'move' | 'from' | 'to' | 'fadeIn' | 'fadeOut';
	/** Where it is now, in quarter notes of the song, and on which track. */
	from: number;
	to: number;
	trackId: string;
	/** Seconds. */
	fadeIn: number;
	fadeOut: number;
	/** Another one is put there, and this one stays. */
	copy: boolean;
}

/** Where a stem's notes come from: its chords, what it plays now, or another track. */
export type NotesFrom = 'chords' | 'own' | { trackId: string };

/** The lowest and the highest lane, in pixels. */
const LANE = [60, 96] as const;

export class StemsView {
	time = $state.raw<TimeView>({ left: 0, scale: 0, width: 0 });
	/** All of the song is shown, and stays so when the window or the song changes. */
	fitted = $state(true);
	/** The clip whose takes are open below its lane. */
	openClip = $state<string | null>(null);
	held = $state.raw<Held | null>(null);
	/** What the panel is about: the stem that is selected, or the whole band. */
	scope = $state<'stem' | 'band'>('band');
	/** Pixels there are for the lanes. */
	height = $state(0);
	/** Whether the strength was left unfolded; null: it was not seen yet. */
	strengthOpen: boolean | null = null;
	/** What is said to who can't see it: the outcome of a key. */
	said = $state('');
	/** By track: where its notes come from when it is made alone, and how many a line from chords has. */
	readonly notesFrom = new SvelteMap<string, NotesFrom>();
	readonly density = new SvelteMap<string, Density>();

	/** What was chosen in a stem's panel, for every key that makes it alone. */
	madeFrom(trackId: string): { from: NotesFrom | undefined; density: Density } {
		return {
			from: this.notesFrom.get(trackId),
			density: this.density.get(trackId) ?? 'medium'
		};
	}

	/** Quarter notes of the song, the last clip included. */
	private beats = 0;
	private projectId: string | null = null;
	private next: TimeView | null = null;
	private frame = 0;
	/** The person has scrolled away from the playhead: it isn't followed until it is in sight again. */
	private left = false;

	/** Pixels the layer with the clips is moved to the left: whole ones of the screen. */
	readonly offset = $derived.by(() => {
		const dpr = globalThis.devicePixelRatio || 1;
		return Math.round(this.time.left * this.time.scale * dpr) / dpr;
	});
	/** Clips are in the page from here to there; in large steps, so that scrolling seldom changes it. */
	private readonly page = $derived(Math.max(200, this.time.width / 2));
	private readonly first = $derived(Math.floor(this.offset / this.page) - 1);
	readonly nearFrom = $derived((this.first * this.page) / this.time.scale);
	readonly nearTo = $derived(((this.first + 5) * this.page) / this.time.scale);

	laneHeight(lanes: number): number {
		return Math.max(LANE[0], Math.min(LANE[1], Math.floor(this.height / Math.max(1, lanes))));
	}

	/** The song as it is now; another project begins with its own view. */
	follow(projectId: string, beats: number, width: number) {
		const other = projectId !== this.projectId;
		const same = !other && beats === this.beats && width === this.time.width;
		if (same || !width) return;
		const first = other || !this.time.scale;
		this.projectId = projectId;
		this.beats = beats;
		if (other) {
			this.openClip = null;
			this.held = null;
			this.notesFrom.clear();
			this.density.clear();
		}
		if (first) {
			this.time = opening(beats, width);
			this.fitted = this.time.scale === whole(beats, width).scale;
		} else this.time = this.fitted ? whole(beats, width) : held({ ...this.time, width }, beats);
		this.next = null;
	}

	/** Several in one frame are drawn once. */
	private change(next: (v: TimeView) => TimeView) {
		this.next = next(this.next ?? this.time);
		this.frame ||= requestAnimationFrame(() => {
			this.frame = 0;
			if (this.next) this.time = this.next;
			this.next = null;
		});
	}

	/** By the person: the playhead is left alone where it is. */
	pan(pixels: number) {
		this.left = true;
		this.change((v) => panned(v, pixels, this.beats));
	}

	/** Around a place in the window; its middle when left out. */
	zoom(factor: number, x = this.time.width / 2) {
		this.fitted = false;
		this.change((v) => zoomed(v, factor, x, this.beats));
	}

	fit() {
		this.fitted = true;
		this.change((v) => whole(this.beats, v.width));
	}

	/** Beats at the left edge, for the scroll bar. */
	goTo(left: number) {
		this.left = true;
		this.change((v) => held({ ...v, left }, this.beats));
	}

	show(from: number, to: number) {
		this.change((v) => withShown(v, from, to, this.beats));
	}

	/** It begins to play: the playhead is what matters. */
	stay() {
		this.left = false;
	}

	/** Called while it plays. */
	followPlayhead(beat: number) {
		if (this.held || this.next) return;
		if (this.left) {
			const x = xOf(this.time, beat);
			this.left = x < 0 || x > this.time.width;
			return;
		}
		const next = following(this.time, beat, this.beats);
		if (next !== this.time) this.time = next;
	}
}

export const stemsView = new StemsView();
