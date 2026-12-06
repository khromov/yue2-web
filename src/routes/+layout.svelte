<script lang="ts">
	import '../app.css';
	import favicon from '#lib/assets/favicon.svg';
	import type { LayoutProps } from './$types';

	let { children }: LayoutProps = $props();
</script>

<svelte:head>
	<link rel="icon" href={favicon} />
	<title>YuE2 in the browser · lyrics to song on WebGPU</title>
	<meta
		name="description"
		content="Make full songs with vocals from a style line and lyrics, entirely in your browser on WebGPU: YuE2-RS-FTW-4.6B and YuE2-3B."
	/>
</svelte:head>

{@render children()}
