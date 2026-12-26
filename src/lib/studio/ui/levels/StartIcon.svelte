<!-- A quick start as five faders seen from afar: the first is the voice. -->
<script lang="ts">
	import type { Start } from './mix';

	let { start }: { start: Start } = $props();

	/** px of 16; 0: not there. */
	const HEIGHTS: Record<Start, readonly number[]> = {
		voice: [15, 6, 6, 6, 6],
		even: [10, 10, 10, 10, 10],
		instrumental: [0, 10, 7, 12, 8],
		made: [8, 14, 11, 6, 10]
	};
</script>

<svg width="23" height="16" viewBox="0 0 23 16" aria-hidden="true">
	{#each HEIGHTS[start] as h, i (i)}
		{#if h}
			<rect x={i * 5} y={16 - h} width="3" height={h} rx="1" />
		{:else}
			<rect x={i * 5} y="14.5" width="3" height="1.5" rx=".75" class="off" />
		{/if}
	{/each}
</svg>

<style>
	svg {
		flex: none;
		display: block;
		fill: currentColor;
	}
	.off {
		opacity: 0.6;
	}
</style>
