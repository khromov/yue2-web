<!--
	The whole song small, every clip a line in its stem's colour, with a window over what the lanes show:
	the scroll bar of the timeline. Drag the window, press beside it, or use the arrows.
-->
<script lang="ts">
	import { stemsTexts } from '../../i18n/stems';
	import type { Project } from '../../model';
	import { dragged } from '../kit/dragged';
	import { placedClips } from './placed';
	import { stemsView } from './stems-view.svelte';

	let {
		sections,
		meter,
		tracks,
		beats
	}: Pick<Project, 'sections' | 'meter' | 'tracks'> & { beats: number } = $props();

	const { t } = stemsTexts;
	let width = $state(0);
	let height = $state(0);

	const time = $derived(stemsView.time);
	/** Pixels here of a quarter note. */
	const scale = $derived(width / Math.max(beats, 1));
	const seen = $derived(time.scale ? time.width / time.scale : beats);
	const all = $derived(time.left <= 0 && seen >= beats);

	function picture(canvas: HTMLCanvasElement) {
		const dpr = devicePixelRatio || 1;
		canvas.width = Math.round(width * dpr);
		canvas.height = Math.round(height * dpr);
		const ctx = canvas.getContext('2d');
		if (!ctx || !tracks.length) return;
		ctx.scale(dpr, dpr);
		const style = getComputedStyle(canvas);
		const step = Math.min(3, (height - 6) / tracks.length);
		const top = (height - step * tracks.length) / 2;
		tracks.forEach((track, i) => {
			ctx.fillStyle = style.getPropertyValue(`--stem-${track.kind}`);
			ctx.globalAlpha = track.mute ? 0.3 : 0.85;
			for (const c of placedClips(sections, meter, track)) {
				if (c.clip.active === null) continue;
				ctx.fillRect(
					c.from * scale + 0.5,
					top + i * step,
					Math.max(1, (c.to - c.from) * scale - 1),
					Math.max(1, step - 1)
				);
			}
		});
	}

	const drag = dragged(() => ({
		start(e) {
			const box = (e.currentTarget as HTMLElement).getBoundingClientRect();
			const at = (e.clientX - box.left) / scale;
			// a press beside the window brings its middle there
			if (at < time.left || at > time.left + seen) stemsView.goTo(at - seen / 2);
		},
		move: (dx) => stemsView.pan((dx / scale) * time.scale),
		end: () => {}
	}));

	function key(e: KeyboardEvent) {
		const step = { ArrowLeft: -0.2, ArrowRight: 0.2, PageUp: -0.9, PageDown: 0.9 }[e.key];
		if (step !== undefined) stemsView.pan(step * time.width);
		else if (e.key === 'Home') stemsView.goTo(0);
		else if (e.key === 'End') stemsView.goTo(beats);
		else return;
		e.preventDefault();
	}
</script>

<div
	bind:clientWidth={width}
	bind:clientHeight={height}
	class={['overview', { all }]}
	role="scrollbar"
	tabindex="0"
	aria-label={t('overview')}
	aria-controls="stems-lanes"
	aria-orientation="horizontal"
	aria-valuemin={0}
	aria-valuemax={100}
	aria-valuenow={Math.round((100 * time.left) / Math.max(1e-6, beats - seen || 1))}
	onkeydown={key}
	{@attach drag}
>
	<canvas aria-hidden="true" {@attach picture}></canvas>
	{#if !all}
		<span
			class="window"
			style:left="{time.left * scale}px"
			style:width="{Math.max(12, Math.min(seen, beats - time.left) * scale)}px"
		></span>
	{/if}
</div>

<style>
	.overview {
		position: relative;
		height: 26px;
		border-radius: 6px;
		background: var(--well);
		overflow: hidden;
		cursor: grab;
		touch-action: none;
	}
	.overview:active {
		cursor: grabbing;
	}
	.all {
		cursor: default;
	}
	canvas {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
	}
	.window {
		position: absolute;
		top: 0;
		bottom: 0;
		border: 1.5px solid var(--muted);
		border-radius: 6px;
		background: rgba(255, 255, 255, 0.07);
	}
	.overview:hover .window {
		border-color: var(--text);
	}
</style>
