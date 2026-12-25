<!--
	One track: its head, and its clips over the song. What is drawn is on one canvas as wide as the
	window; what can be pressed lies over it in the page and moves with one transform.
-->
<script lang="ts">
	import { stemsTexts } from '../../i18n/stems';
	import { secondsPerBeat, type Project, type Track } from '../../model';
	import { waveOf } from '../../state/waves.svelte';
	import { studio } from '../../state/studio.svelte';
	import ClipBox from './ClipBox.svelte';
	import ClipWork from './ClipWork.svelte';
	import { drawLane, laneColours, liftOf, noteBoxes, pictureGain, type LaneColours } from './draw';
	import LaneHead from './LaneHead.svelte';
	import { trackNames } from '../shared/names';
	import type { Point } from '../kit/popover';
	import { chooseTrack } from './actions';
	import { hearing } from './heard-now.svelte';
	import { placedClips, rowsOf, shownClips, type PlacedClip } from './placed';
	import { clipPlace } from './texts';
	import { stemsView } from './stems-view.svelte';
	import TakeLanes from './TakeLanes.svelte';
	import type { TakeSteps } from './take-steps.svelte';
	import { ticks, xOf } from './time-view';
	import { jobOn } from './work';

	let {
		track,
		index,
		count,
		height: usual,
		sections,
		meter,
		tempo,
		names,
		steps,
		source,
		entry,
		word,
		onremove,
		onmenu
	}: {
		track: Track;
		index: number;
		count: number;
		/** Pixels. */
		height: number;
		sections: Project['sections'];
		meter: Project['meter'];
		tempo: number;
		/** Of the sections. */
		names: readonly string[];
		steps: TakeSteps;
		/** The clip the pointer holds, where it was. */
		source: PlacedClip | null;
		/** The clip Tab leads to. */
		entry: string | null;
		/** "Out of date" is written on the clips. */
		word: boolean;
		/** The track is to be deleted. */
		onremove: () => void;
		onmenu: (clipId: string, at: Point) => void;
	} = $props();

	const { t } = stemsTexts;
	const name = $derived(trackNames(studio.project.tracks)[track.id]);
	const chosen = $derived(studio.view.trackId === track.id && stemsView.scope === 'stem');

	const placed = $derived(placedClips(sections, meter, track));
	const shown = $derived(shownClips(placed, track.id, stemsView.held, source));
	/** Higher where clips lie on the same bars; not while one is held, or it would jump about. */
	const most = $derived(Math.max(1, ...rowsOf(placed).map((r) => r.rows)));
	const height = $derived(Math.round(usual * (1 + (most - 1) * 0.6)));
	const near = $derived.by(() => {
		const rows = rowsOf(shown);
		return shown
			.map((c, i) => ({ ...c, at: { ...rows[i], height: height / rows[i].rows } }))
			.filter(
				(c) =>
					(c.to > stemsView.nearFrom && c.from < stemsView.nearTo) ||
					c.clip.id === studio.view.clipId
			);
	});
	const placeOf = (sectionId: string | null) =>
		sectionId === null ? null : (names[sections.findIndex((s) => s.id === sectionId)] ?? null);

	/** Sections where something is on its way and nothing is there yet. */
	const coming = $derived(
		sections.flatMap((s, i) => {
			if (placed.some((c) => c.clip.sectionId === s.id)) return [];
			const job = jobOn(studio, track, s.id);
			return job ? [{ id: s.id, from: studio.starts[i], to: studio.starts[i + 1], job }] : [];
		})
	);

	const opened = $derived(placed.find((c) => c.clip.id === stemsView.openClip) ?? null);

	// ------------------------------------------------------------------------------ the picture

	let colours: LaneColours | null = null;
	const width = $derived(stemsView.time.width);
	const run = $derived(studio.view.run);
	/** The whole band in the sections selected: all their clips are what a press makes anew. */
	const band = $derived(run !== null && stemsView.scope === 'band');
	const inRun = (sectionId: string | null) =>
		sectionId !== null && studio.view.isSelected(sectionId);

	function picture(canvas: HTMLCanvasElement) {
		const dpr = devicePixelRatio || 1;
		const [w, h] = [Math.round(width * dpr), Math.round(height * dpr)];
		if (!w || !h) return;
		if (canvas.width !== w || canvas.height !== h) [canvas.width, canvas.height] = [w, h];
		const ctx = canvas.getContext('2d');
		if (!ctx) return;
		// asked once: a track stays of its kind
		colours ??= laneColours(canvas);
		const { time, offset } = stemsView;
		const x = (beat: number) => beat * time.scale - offset;
		const pixels = time.scale / secondsPerBeat(tempo);
		const clips = near.map((c) => {
			const { clip } = c;
			const plays = hearing.takes.get(clip.id) ?? steps.of(clip);
			const take = clip.takes.find((k) => k.id === plays) ?? null;
			const at = take && {
				...take,
				from: take.from + c.later * secondsPerBeat(tempo)
			};
			const wave = at && waveOf({ tempo }, { length: c.to - c.from }, at);
			return {
				x: x(c.from),
				width: (c.to - c.from) * time.scale,
				peaks: wave && studio.waves.of(wave.assetId),
				from: wave?.from ?? 0,
				to: wave?.to ?? 0,
				gain: pictureGain(clip),
				notes: at && !wave ? noteBoxes(at.notes, { length: c.to - c.from }, at, tempo) : null,
				fadeIn: c.fadeIn * pixels,
				fadeOut: c.fadeOut * pixels,
				lit: clip.id === studio.view.clipId || (band && inRun(clip.sectionId)),
				silent: take === null,
				dim: track.mute,
				stale: studio.staleReasons(clip.id).length > 0,
				y: c.at.row * c.at.height,
				height: c.at.height
			};
		});
		const lift = liftOf(clips.map((c) => c.peaks));
		for (const c of clips) c.gain *= lift;
		const lines = ticks(time, meter).map((line) => ({
			...line,
			x: xOf(time, line.beat),
			section: studio.starts.some((s) => Math.abs(s - line.beat) < 1e-6)
		}));
		const here = run && {
			x: x(studio.starts[run.first]),
			width: (studio.starts[run.last + 1] - studio.starts[run.first]) * time.scale,
			all: band
		};
		drawLane(ctx, { width, height, dpr, top: 22 }, lines, clips, colours, here);
	}
</script>

<div class="lane" data-stem={track.kind} style:height="{height}px" role="group" aria-label={name}>
	<LaneHead {track} {index} {count} {chosen} onchoose={() => chooseTrack(track.id)} {onremove} />
	<div class={['track', { muted: track.mute }]} data-lane={track.id}>
		<canvas aria-hidden="true" {@attach picture}></canvas>
		<div class="clips" style:transform="translate3d({-stemsView.offset}px, 0, 0)">
			{#each coming as c (c.id)}
				<div
					class="coming"
					role="group"
					aria-label={t('clip.coming', { place: placeOf(c.id) ?? '' })}
					style:left="{c.from * stemsView.time.scale}px"
					style:width="{(c.to - c.from) * stemsView.time.scale}px"
				>
					<ClipWork job={c.job} width={(c.to - c.from) * stemsView.time.scale} />
				</div>
			{/each}
			{#each near as c (c.copy ? `copy ${c.clip.id}` : c.clip.id)}
				<ClipBox
					shown={c}
					place={clipPlace(name, c, { sections, meter })}
					row={c.at}
					{word}
					{steps}
					job={jobOn(studio, track, c.clip.sectionId)}
					chosen={studio.view.clipId === c.clip.id && !c.copy}
					stop={entry === c.clip.id}
					{onmenu}
				/>
			{/each}
		</div>
	</div>
</div>
{#if opened}
	<TakeLanes {track} placed={opened} {tempo} {steps} place={placeOf(opened.clip.sectionId)} />
{/if}

<style>
	.lane {
		display: grid;
		grid-template-columns: var(--heads) 1fr;
		border-bottom: 1px solid var(--line);
	}
	.track {
		position: relative;
		min-width: 0;
		/* not hidden: that could still be scrolled, by a clip that gets the focus outside the window */
		overflow: clip;
		background: var(--bg-2);
		touch-action: pan-y;
	}
	.muted canvas {
		opacity: 0.45;
	}
	canvas {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
	}
	.clips {
		position: absolute;
		inset: 0;
		width: 0;
		will-change: transform;
	}
	.coming {
		position: absolute;
		top: 3px;
		bottom: 3px;
		border: 1px dashed color-mix(in srgb, var(--stem) 55%, transparent);
		border-radius: 6px;
	}
</style>
