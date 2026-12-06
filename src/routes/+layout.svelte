<script lang="ts">
	// Self-hosted type (no font CDN): display, text, numbers and the LCD readouts
	import '@fontsource-variable/unbounded';
	import '@fontsource-variable/geist';
	import '@fontsource-variable/geist-mono';
	import '@fontsource-variable/doto';
	import '../app.css';
	import favicon from '#lib/assets/favicon.svg';
	import type { LayoutProps } from './$types';

	let { children }: LayoutProps = $props();
</script>

<svelte:head>
	<link rel="icon" href={favicon} />
	<meta name="theme-color" content="#09090b" />
	<title>YuE2 in the browser · lyrics to song on WebGPU</title>
	<meta
		name="description"
		content="Make full songs with vocals from a style line and lyrics, entirely in your browser on WebGPU: YuE2-RS-FTW-4.6B and YuE2-3B."
	/>
</svelte:head>

{@render children()}
