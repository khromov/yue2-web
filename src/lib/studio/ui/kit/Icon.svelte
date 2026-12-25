<!--
	One of the studio's icons (icons.ts), in the colour of the text around it. Decoration beside words
	or inside a named control: hidden from screen readers.
-->
<script lang="ts">
	import { ICONS, type IconName } from './icons';

	let { name, size = 18 }: { name: IconName; /** px */ size?: number } = $props();

	const drawing = $derived(ICONS[name]);
</script>

<svg viewBox="0 0 20 20" width={size} height={size} aria-hidden="true" focusable="false">
	{#if drawing.solid}<path class="solid" d={drawing.solid} />{/if}
	{#if drawing.line}<path class="line" d={drawing.line} />{/if}
</svg>

<style>
	svg {
		display: block;
		flex: none;
	}
	.solid {
		fill: currentColor;
	}
	.line {
		fill: none;
		stroke: currentColor;
		stroke-width: 1.5;
		stroke-linecap: round;
		stroke-linejoin: round;
	}
</style>
