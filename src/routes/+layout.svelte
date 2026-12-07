<script lang="ts">
	// Self-hosted type (no font CDN): display, text, numbers and the LCD readouts
	import '@fontsource-variable/unbounded';
	import '@fontsource-variable/geist';
	import '@fontsource-variable/geist-mono';
	import '@fontsource-variable/doto';
	import '../app.css';
	import favicon from '#lib/assets/favicon.svg';
	import { t } from '../lib/i18n/i18n.svelte';
	import type { LayoutProps } from './$types';

	let { children }: LayoutProps = $props();
</script>

<svelte:head>
	<link rel="icon" href={favicon} />
	<meta name="theme-color" content="#09090b" />
	<title>{t('meta.title')}</title>
	<meta name="description" content={t('meta.description')} />
</svelte:head>

{@render children()}
