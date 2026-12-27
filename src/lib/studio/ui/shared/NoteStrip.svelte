<!-- The notes of a take as small bars, high and low, where another has its waveform. -->
<script lang="ts">
	import type { Note } from '../../model';
	import { pitchEnds } from '../song/outline';

	let {
		notes,
		from = 0,
		beats
	}: {
		/** Quarter notes from anywhere. */
		notes: readonly Note[];
		/** Where the strip begins on that count, and how long it is. */
		from?: number;
		beats: number;
	} = $props();

	const shown = $derived(notes.filter((n) => n.start + n.length > from && n.start < from + beats));
	const { low, high } = $derived(pitchEnds(shown));
	/** 0 at the bottom, 1 at the top; what hardly moves runs through the middle. */
	const height = (pitch: number) => 0.5 + (pitch - (low + high) / 2) / Math.max(6, high - low);
</script>

<svg viewBox="0 0 {beats} 100" preserveAspectRatio="none" aria-hidden="true">
	{#each shown as n, i (i)}
		<rect
			x={n.start - from}
			y={86 - 80 * height(n.pitch)}
			width={Math.max(0.06, n.length * 0.94)}
			height="8"
		/>
	{/each}
</svg>

<style>
	svg {
		display: block;
		width: 100%;
		height: 100%;
		fill: currentColor;
	}
</style>
