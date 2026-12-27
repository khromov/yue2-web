<!--
	The studio: the frame that stays (the song, playing it, its sections, what is being made, the
	tabs) around the tab that is open. src/routes/+page.svelte loads it in the browser only, after the
	page has started, and keeps the page hidden until it calls `onready`, 4 s at most.
-->
<script lang="ts">
	import './kit/studio.css';
	import { onMount } from 'svelte';
	import { MediaQuery } from 'svelte/reactivity';
	import { studio } from '../state/studio.svelte';
	import { stateTexts } from '../state/texts';
	import { commandOf, repeats, type Command } from './shell/keys';
	import { platform } from './kit/platform.svelte';
	import Empty from './kit/Empty.svelte';
	import Toasts from './kit/Toasts.svelte';
	import {
		frame,
		goTo,
		isRecording,
		nextLoop,
		openKeys,
		playOrStop,
		say,
		toStart
	} from './shell/frame.svelte';
	import { shellTexts } from '../i18n/shell';
	import { voiceTexts } from '../i18n/voice';
	import { beatsPerBar } from '../model';
	import Arrivals from './shared/Arrivals.svelte';
	import Confirm from './shared/Confirm.svelte';
	import { bring } from './shared/bring.svelte';
	import { fileKind } from './shared/files';
	import Fallback from './shell/Fallback.svelte';
	import Introduce from './shell/Introduce.svelte';
	import Keys from './shell/Keys.svelte';
	import { tellNews, undoStep } from './shell/news.svelte';
	import Notices from './shell/Notices.svelte';
	import Opening from './shell/Opening.svelte';
	import Small from './shell/Small.svelte';
	import { isSongFile, openSongFile } from './shell/song-file';
	import Songs from './shell/Songs.svelte';
	import SongStrip from './shell/SongStrip.svelte';
	import Stage from './shell/Stage.svelte';
	import TabBar from './shell/TabBar.svelte';
	import { loadAhead, STEPS } from './shell/tabs';
	import TopBar from './shell/TopBar.svelte';
	import Hearing from './stems/Hearing.svelte';

	let { onready }: { onready: () => void } = $props();

	/**
	 * Whether the bar says what is only listened to: Stems has it in its panel, and the takes in Record
	 * say it on their own keys.
	 */
	const listens = $derived.by(() => {
		const { tab } = studio.view;
		if (tab === 'record') return studio.transport.audition?.type === 'song';
		return tab === 'song' || tab === 'levels' || tab === 'export';
	});

	const { t } = shellTexts;
	const { edits, intake, transport, view } = studio;

	/** Under this the editor doesn't fit; the song can still be heard. */
	const wide = new MediaQuery('min-width: 1024px', true);

	/** The first tab is on the page: from here on something may come over it. */
	let there = $state(false);

	$effect(platform.look);
	tellNews();

	onMount(() => {
		void studio.init();
		return leave;
	});
	// a narrow window has no tab to wait for
	$effect(() => {
		if (studio.ready && !wide.current) onready();
	});

	/** To Quick song: jobs go on there, but nothing is heard or recorded that can't be stopped. */
	function leave() {
		frame.songs = frame.queue = frame.keys = frame.intro = false;
		if (intake.recording === 'recording') void intake.stop().then(() => intake.close());
		else intake.close();
		if (transport.playing) transport.stop();
		transport.stopPreview();
		removeEventListener('keydown', keydown);
	}

	// ------------------------------------------------------------------------ keys

	/** The focus came where it is with the pointer. */
	let clicked = false;

	function sectionBy(step: 1 | -1) {
		const { starts } = studio;
		// back: to the start of this one first, as a player's key does
		const to =
			step > 0
				? starts.slice(0, -1).find((s) => s > transport.at + 1e-3)
				: starts.findLast((s) => s < transport.at - 0.5);
		if (to !== undefined) goTo(to);
	}
	function barBy(step: 1 | -1) {
		const bar = beatsPerBar(studio.project.meter);
		const at = transport.at / bar;
		const to = step > 0 ? Math.floor(at + 1e-3) + 1 : Math.ceil(at - 0.1) - 1;
		goTo(Math.max(0, Math.min(to * bar, Math.max(0, transport.beats - bar))));
	}

	function run(command: Command) {
		switch (command) {
			case 'play':
				return playOrStop();
			case 'start':
				return toStart();
			case 'loop':
				return nextLoop();
			case 'metronome': {
				const on = !transport.metronome.on;
				transport.setMetronome(on);
				return say(t(on ? 'metronome.on' : 'metronome.off'));
			}
			case 'voice':
				return say(voiceTexts.t(studio.reader.toggle() ? 'said.on' : 'said.off'));
			case 'bar-back':
				return barBy(-1);
			case 'bar-on':
				return barBy(1);
			case 'section-back':
				return sectionBy(-1);
			case 'section-on':
				return sectionBy(1);
			case 'undo':
				return undoStep();
			case 'redo':
				return void studio.redo();
			case 'save':
				edits.end();
				return void studio.save();
			case 'none':
				// Escape closes what is open before it means the selection
				if (!document.querySelector(':popover-open')) view.selectRun(null);
				return;
			case 'help':
				return void openKeys();
			default:
				return view.setTab(STEPS[Number(command.slice(4)) - 1]);
		}
	}

	/**
	 * The tab that is open deals with a key first, and its window listener came after this one's: so
	 * this one goes to the end of the line at every press.
	 */
	function lineUp(e: KeyboardEvent) {
		if (e.key === 'Tab') clicked = false;
		removeEventListener('keydown', keydown);
		addEventListener('keydown', keydown, { once: true });
	}
	function keydown(e: KeyboardEvent) {
		if (!studio.ready || !wide.current) return;
		const command = commandOf(e, platform.mac, clicked);
		if (!command) return;
		if (command !== 'none') e.preventDefault();
		if (!e.repeat || repeats(command)) run(command);
	}
	/** Firefox presses a button when the space bar is let go, whatever became of its press. */
	function keyup(e: KeyboardEvent) {
		if (e.key === ' ' && clicked && (e.target as Element).closest?.('button, a, summary'))
			e.preventDefault();
	}

	// ------------------------------------------------------------------------ files

	/**
	 * What no tab wanted for itself: a song file is opened, sounds and MIDI come in where the song
	 * stands, and nothing else may take the place of the page.
	 */
	function dropped(e: DragEvent) {
		if (e.defaultPrevented || !e.dataTransfer?.types.includes('Files')) return;
		e.preventDefault();
		if (e.type !== 'drop') return;
		const files = [...e.dataTransfer.files];
		const song = files.find(isSongFile);
		if (song) void openSongFile(song);
		else if (studio.ready && studio.canEdit && !isRecording()) void bring(files.filter(fileKind));
	}
</script>

<svelte:window
	onkeydowncapture={lineUp}
	onkeyup={keyup}
	onpointerdown={() => (clicked = true)}
	ondragover={dropped}
	ondrop={dropped}
/>

<svelte:boundary
	onerror={(e) => {
		console.error(e);
		onready();
	}}
>
	{#if studio.ready}
		{#if wide.current}
			<div class="studio">
				<h1 class="sr-only">YuE2 Studio: {studio.project.name || stateTexts.t('untitled')}</h1>
				<TopBar />
				<SongStrip />
				<Notices />
				<main>
					<Stage
						onfirst={() => {
							onready();
							there = true;
							loadAhead();
						}}
					/>
					<Opening />
				</main>
				{#if listens}<Hearing bar />{/if}
				<TabBar />
				<div class="messages"><Toasts news={false} /></div>
			</div>
			<Songs />
			<Keys />
			<Arrivals />
			<Confirm />
			<Fallback />
			<Introduce {there} />
		{:else}
			<Small />
			<Toasts />
		{/if}
		<!-- at the top: below the page it would make it a pixel longer than the window -->
		<div class="sr-only" style="top: 0" role="status">{frame.said}</div>
	{/if}
	{#snippet failed()}
		<main class="broken">
			<Empty title={t('broken')} icon="error">
				{t('brokenText')}
				{#snippet actions()}
					<button type="button" onclick={() => location.reload()}>{t('notice.reload')}</button>
				{/snippet}
			</Empty>
		</main>
	{/snippet}
</svelte:boundary>

<style>
	.studio {
		display: flex;
		flex-direction: column;
		height: 100vh;
		height: 100dvh;
		min-height: 480px;
		overflow: hidden;
		--toasts-bottom: 70px;
	}
	main {
		position: relative;
		flex: 1;
		display: flex;
		flex-direction: column;
		min-height: 0;
	}
	/* what needs an answer, in the middle: at the right the tabs have the key that makes something */
	.messages > :global(section) {
		right: auto;
		left: 50%;
		translate: -50% 0;
		justify-items: center;
	}
	.messages > :global(section > div) {
		justify-items: center;
	}
	.broken {
		min-height: 100vh;
		justify-content: center;
	}
	.studio > :global(:not(main)) {
		flex: none;
	}
</style>
