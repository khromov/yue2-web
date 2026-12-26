<!--
	Brings the introduction (ui/intro/) when it is time: by itself over the first tab of a first visit, and when
	somebody asks for it (openIntro() in frame.svelte.ts). It is loaded only then, beside the studio, which is
	there already; if it can't be loaded, the studio does without.
-->
<script lang="ts">
	import { untrack } from 'svelte';
	import { studio } from '../../state/studio.svelte';
	import { inThisTab, introduced, isStarter, setIntroduced } from './first-visit';
	import { frame } from './frame.svelte';

	let { there }: { /** The first tab is on the page. */ there: boolean } = $props();

	const load = () => import('../intro/Introduction.svelte');
	type Introduction = Awaited<ReturnType<typeof load>>['default'];
	let Introduction = $state.raw<Introduction | null>(null);
	/** It came by itself. */
	let first = $state(false);
	/** Lets another tab have it. */
	let release: (() => void) | undefined;

	const { library } = studio;
	const starter = $derived(isStarter(studio.project, library.list?.length));

	// asked once: not again when the song is changed, or the window made wide again
	let decided = introduced();
	$effect(() => {
		// a link to a song that isn't here has something to say of its own, and so has another tab with the song
		const elsewhere = studio.askedForGone || frame.linkGone || studio.readOnly;
		if (decided || !there || !starter || elsewhere) return;
		decided = true;
		untrack(() => void begin());
	});

	/** The studio is seen as it is before anything comes over it, ms. */
	const LOOK = 450;

	async function begin() {
		const closed = new Promise<void>((resolve) => (release = resolve));
		const seen = new Promise((resolve) => setTimeout(resolve, LOOK));
		if (!(await inThisTab(closed)) || introduced()) return release?.();
		// what takes its time is on the way meanwhile; if it can't be had, that is dealt with below
		load().catch(() => {});
		await seen;
		if (gone || !starter) return release?.();
		first = frame.intro = true;
	}

	$effect(() => {
		if (!frame.intro || Introduction) return;
		load().then(
			(loaded) => (Introduction = loaded.default),
			(e) => {
				console.error(e);
				frame.intro = first = false;
				release?.();
			}
		);
	});

	// a song file was dropped on the page meanwhile: that is what somebody wants to see
	$effect(() => {
		if (first && frame.intro && !starter) untrack(close);
	});

	function close() {
		frame.intro = first = false;
		setIntroduced();
		release?.();
	}
	/** The studio was left before it came. */
	let gone = false;
	$effect(() => () => {
		gone = true;
		release?.();
	});
</script>

{#if frame.intro && Introduction}
	<Introduction {starter} onclose={close} />
{/if}
