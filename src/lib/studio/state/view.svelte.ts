// What is selected, for all tabs together: a tab shows what another one picked. Ids throughout, as
// things move and go while they are selected; what is gone is no longer selected.

import { clipStart, sectionStarts, type Clip, type Section, type Track } from '../model';
import type { Run } from '../make/jobs';
import { FIRST_TAB, type TabId } from './address';
import type { StudioDocument } from './document.svelte';
import { findClip } from './edits';
import { idsOf, runOfPick, type SectionPick } from './runs';

/** A place for a chord: a beat of a section, in quarter notes from its start, and how long. */
export interface ChordPlace {
	sectionId: string;
	beat: number;
	beats: number;
}

export class View {
	/** The tab shown. Set by setTab() and by the address (studio.svelte.ts). */
	tab = $state<TabId>(FIRST_TAB);
	private pick = $state.raw<SectionPick | null>(null);
	private wantedTrack = $state<string | null>(null);
	private wantedClip = $state<string | null>(null);
	private place = $state.raw<ChordPlace | null>(null);

	private readonly doc: StudioDocument;
	/** The address follows. */
	onTab: (tab: TabId) => void = () => {};
	/** A loop over the selection follows. */
	onRun: () => void = () => {};

	constructor(doc: StudioDocument) {
		this.doc = doc;
	}

	setTab(tab: TabId) {
		if (tab === this.tab) return;
		this.tab = tab;
		this.onTab(tab);
	}

	// -------------------------------------------------------------------------------- sections

	/** The sections selected, as indices; null: none. */
	readonly run: Run | null = $derived.by(() => runOfPick(this.doc.project, this.pick));
	readonly sectionIds: readonly string[] = $derived.by(() => idsOf(this.doc.project, this.run));
	/** The one section selected, or the first of several. */
	readonly section: Section | null = $derived.by(
		() => this.run && this.doc.project.sections[this.run.first]
	);

	/** `extend`: from where the selection began to here (Shift). */
	selectSection(id: string, { extend = false }: { extend?: boolean } = {}) {
		this.pick =
			extend && this.pick && this.run
				? { anchor: this.pick.anchor, head: id }
				: { anchor: id, head: id };
		if (this.place && this.place.sectionId !== id) this.place = null;
		this.onRun();
	}

	selectRun(run: Run | null) {
		const { sections } = this.doc.project;
		const [a, b] = [sections[run?.first ?? -1], sections[run?.last ?? -1]];
		this.pick = a && b ? { anchor: a.id, head: b.id } : null;
		this.onRun();
	}

	isSelected(sectionId: string): boolean {
		return this.sectionIds.includes(sectionId);
	}

	// -------------------------------------------------------------------------------- track, clip

	readonly track: Track | null = $derived.by(
		() => this.doc.project.tracks.find((t) => t.id === this.wantedTrack) ?? null
	);
	private readonly found = $derived.by(() =>
		this.wantedClip === null ? null : findClip(this.doc.project, this.wantedClip)
	);
	readonly clip: Clip | null = $derived(this.found?.clip ?? null);
	readonly trackId: string | null = $derived(this.track?.id ?? null);
	readonly clipId: string | null = $derived(this.clip?.id ?? null);

	selectTrack(id: string | null) {
		this.wantedTrack = id;
		if (this.found && this.found.track.id !== id) this.wantedClip = null;
	}

	/** Its track and its section with it. */
	selectClip(id: string | null) {
		this.wantedClip = id;
		const { found } = this;
		if (!found) return;
		this.wantedTrack = found.track.id;
		const p = this.doc.project;
		const at = clipStart(p, found.clip);
		if (at === null) return;
		const starts = sectionStarts(p);
		const sectionId =
			found.clip.sectionId ??
			p.sections.find((_, i) => at >= starts[i] - 1e-6 && at < starts[i + 1] - 1e-6)?.id;
		if (sectionId && !this.isSelected(sectionId)) this.selectSection(sectionId);
	}

	// -------------------------------------------------------------------------------- chords

	/** The place a chord goes to; null: none is chosen. */
	readonly chordPlace: ChordPlace | null = $derived.by(() => {
		const { place } = this;
		return place && this.doc.project.sections.some((s) => s.id === place.sectionId) ? place : null;
	});

	selectChord(place: ChordPlace | null) {
		if (place && this.section?.id !== place.sectionId) this.selectSection(place.sectionId);
		this.place = place;
	}

	/** Another project is shown: nothing of the last one is selected. */
	clear() {
		this.pick = null;
		this.wantedTrack = null;
		this.wantedClip = null;
		this.place = null;
	}
}
