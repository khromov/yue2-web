<script lang="ts">
	// Self-hosted type (no font CDN): display, text, numbers and the LCD readouts
	import '@fontsource-variable/unbounded';
	import '@fontsource-variable/geist';
	import '@fontsource-variable/geist-mono';
	import '@fontsource-variable/doto';
	import '../app.css';
	import favicon from '#lib/assets/favicon.svg';
	import { onMount, tick } from 'svelte';
	import { afterNavigate } from '$app/navigation';
	import { page } from '$app/state';
	import { locale, startLocale, t } from '../lib/i18n/i18n.svelte';
	import { heldWork, release } from '../lib/ui/hold';
	import type { LayoutProps } from './$types';

	let { children }: LayoutProps = $props();

	/** Quick song has a title and a description of its own; the rest are the studio's. */
	const quick = $derived(page.route.id === '/quick');

	// The page hydrated as it was prerendered: in English, with the default settings. Now the
	// visitor's language (and, in the page's own onMount, the studio, or Quick song's saved settings
	// and a share link's song once read); once the page shows them, it is shown if src/app.html held it
	// (src/lib/ui/hold.ts). Shown even if the start fails: the page, or its error, beats a hidden one.
	onMount(() => {
		try {
			startLocale();
		} finally {
			void tick()
				.then(heldWork)
				.then(() => tick())
				.finally(() => release(locale()));
		}
	});

	// Look for a new service worker on every navigation, client-side ones included (browsers
	// look on full page loads, not on those). A new one installs in the background and takes
	// over once no tab of the old version is open (src/service-worker).
	afterNavigate(() => {
		void navigator.serviceWorker
			?.getRegistration()
			.then((registration) => registration?.update())
			.catch(() => {}); // offline, or no worker
	});
</script>

<svelte:head>
	<link rel="icon" href={favicon} />
	<meta name="theme-color" content="#09090b" />
	<title>{t(quick ? 'meta.quickTitle' : 'meta.title')}</title>
	<meta name="description" content={t(quick ? 'meta.quickDescription' : 'meta.description')} />
</svelte:head>

{@render children()}
