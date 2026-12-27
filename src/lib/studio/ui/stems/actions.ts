// What can be done to the clip that is selected, from its menu, the keys below the lanes and the
// keyboard alike.

import { gainFor } from '../../make/levels';
import { chooseTake } from '../../make/takes';
import { beatsPerBar, type Clip } from '../../model';
import { findClip, SHORTEST } from '../../state/edits';
import { studio } from '../../state/studio.svelte';
import * as assets from '../../store/assets';
import { stemsTexts } from '../../i18n/stems';
import { stepOf } from './grid';
import { clipIn, placedClips, runOfClip, type PlacedClip } from './placed';
import { stemsView } from './stems-view.svelte';
import type { TakePick } from './takes';

const { t } = stemsTexts;

/** Where a clip lies, and on which track; null: it is gone. */
export function findPlaced(clipId: string | null): { placed: PlacedClip; trackId: string } | null {
	const { sections, meter, tracks } = studio.project;
	for (const track of tracks) {
		const placed = placedClips(sections, meter, track).find((c) => c.clip.id === clipId);
		if (placed) return { placed, trackId: track.id };
	}
	return null;
}

// ------------------------------------------------------------------------------ one selection

/** The sections the selected clip was last put in line with. */
let inLine = '';
const sectionsNow = () => studio.view.sectionIds.join();

/** Selects a clip with its track and the sections it is there for: that is what the panel is about. */
export function choose(clipId: string) {
	const { view, project } = studio;
	view.selectClip(clipId);
	const found = findPlaced(clipId)?.placed;
	const run = found && runOfClip(project, found);
	if (run) view.selectRun(run);
	stemsView.scope = 'stem';
	inLine = sectionsNow();
}

/** Selects a track, and its clip in the sections that are selected if there is one to speak of. */
export function chooseTrack(trackId: string) {
	const { view, project } = studio;
	const track = project.tracks.find((t) => t.id === trackId);
	if (!track) return;
	const clips = placedClips(project.sections, project.meter, track);
	const { run } = view;
	const own = clipIn(project, clips, run, view.clipId);
	view.selectClip(own);
	view.selectTrack(trackId);
	// a clip selects the section it begins in, which need not be the one that was asked for
	if (own) view.selectRun(run);
	stemsView.scope = 'stem';
	inLine = sectionsNow();
}

/** Selects the whole band in the sections: no clip is what the keys and the bin are about then. */
export function chooseBand() {
	studio.view.selectClip(null);
	stemsView.scope = 'band';
	inLine = sectionsNow();
}

/** Selects a place on a track where no clip is. */
export function chooseEmpty(trackId: string, sectionId: string | null, extend: boolean) {
	const { view } = studio;
	view.selectClip(null);
	view.selectTrack(trackId);
	if (sectionId) view.selectSection(sectionId, { extend });
	else view.selectRun(null);
	stemsView.scope = 'stem';
	inLine = sectionsNow();
}

/**
 * Other sections were selected, in the strip, over the lanes or on another tab: the clip goes along to
 * the same track there, so that the panel, its takes, the bin and "Make" are always about one place.
 */
export function followSections() {
	const { view } = studio;
	if (sectionsNow() === inLine) return;
	inLine = sectionsNow();
	if (stemsView.scope === 'stem' && view.trackId) chooseTrack(view.trackId);
	else view.selectClip(null);
}

/** The tab is opened: a clip that was picked on another one is what it is about. */
export function takeUp() {
	const { view } = studio;
	if (view.clipId) stemsView.scope = 'stem';
	inLine = '-';
	followSections();
}

export const selected = (): PlacedClip | null =>
	studio.view.clipId === null ? null : (findPlaced(studio.view.clipId)?.placed ?? null);

/** Why it can't be cut at the playhead; null: it can. */
export function whyNotSplit(c: PlacedClip | null): string | null {
	if (!c) return t('why.noClip');
	const { at } = studio.transport;
	return at >= c.from + SHORTEST && at <= c.to - SHORTEST ? null : t('why.playhead');
}

export const split = (c: PlacedClip): boolean =>
	whyNotSplit(c) === null && studio.edits.splitClip(c.clip.id, studio.transport.at);

/** Once more, right behind it; the new one is selected. */
export function duplicate(c: PlacedClip): string | null {
	const id = studio.edits.copyClip(c.clip.id, c.to);
	if (id) choose(id);
	return id;
}

/** Steps of a bar or a beat, later or earlier. */
export function move(c: PlacedClip, steps: number, grid: 'bar' | 'beat'): boolean {
	const by = steps * stepOf(grid, studio.project.meter);
	return studio.edits.moveClip(c.clip.id, Math.max(0, c.from + by));
}

/** One of its ends, by beats. */
export function trim(c: PlacedClip, end: 'from' | 'to', steps: number): boolean {
	const by = steps * stepOf('beat', studio.project.meter);
	return end === 'from'
		? studio.edits.trimClip(c.clip.id, c.from + by, c.to)
		: studio.edits.trimClip(c.clip.id, c.from, c.to + by);
}

/** The nearest bar line, for a clip that begins between two; null: it is on one. */
export function barNear(c: PlacedClip): number | null {
	const bar = studio.edits.snap(c.from);
	return Math.abs(bar - c.from) < 1e-3 ? null : bar;
}

/** Whether a section begins inside it. */
export const crossesSections = (c: PlacedClip): boolean =>
	studio.starts.some((s) => s > c.from + 1e-3 && s < c.to - 1e-3);

/** A take to go back to from silence: the newest. */
export const lastTake = (clip: Clip): string | null => clip.takes.at(-1)?.id ?? null;

/** "bar 9", "bar 9, beat 3" */
export function placeText(beat: number): string {
	const { meter } = studio.project;
	const bar = beatsPerBar(meter);
	const n = Math.floor(beat / bar + 1e-6);
	const inBar = (beat - n * bar) / (4 / meter.unit);
	return inBar < 0.01
		? t('at.bar', { bar: n + 1 })
		: t('at.beat', { bar: n + 1, beat: Math.floor(inBar + 1e-6) + 1 });
}

// ------------------------------------------------------------------------------ several at once

let asked = 0;

/**
 * Takes for several clips in one step to undo: a stem's take in the whole song. As with one, parts
 * made alone are measured first, to be as loud as what they take the place of; what was chosen for a
 * clip meanwhile stays, and of two such choices the later one counts.
 */
export async function usePicks(picks: readonly TakePick[]): Promise<boolean> {
	const mine = ++asked;
	const { project } = studio;
	const chosen: (TakePick & { was: string | null; gain: number })[] = [];
	for (const pick of picks) {
		const was = findClip(project, pick.clipId)?.clip.active ?? null;
		const gain = await gainFor(assets, project, pick.clipId, pick.takeId);
		chosen.push({ ...pick, was, gain });
	}
	if (mine !== asked || studio.project.id !== project.id) return false;
	return studio.edit('take.choose', (p) =>
		chosen.reduce((q, { clipId, takeId, was, gain }) => {
			const clip = findClip(q, clipId)?.clip;
			return clip && clip.active === was ? chooseTake(q, clipId, takeId, gain) : q;
		}, p)
	);
}
