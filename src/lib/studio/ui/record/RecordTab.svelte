<!--
	The Record tab: the song to sing or play to at the top, the takes under it, the microphone and the
	headphones at the side. The bar with the big key has its place at the foot of the page, whatever
	comes and goes above it: who starts with the pointer on it stops with it there. A take that is being
	turned into an AI stem has the whole tab.
-->
<script lang="ts">
	import { onMount } from 'svelte';
	import { beatsPerBar } from '../../model';
	import { findTake } from '../../state/edits';
	import { studio } from '../../state/studio.svelte';
	import { recordTexts } from '../../i18n/record';
	import Empty from '../kit/Empty.svelte';
	import Icon from '../kit/Icon.svelte';
	import { matches, typesIn } from '../kit/shortcuts';
	import { bring } from '../shared/bring.svelte';
	import { isSongFile } from '../shell/song-file';
	import { showKeys } from '../shell/tab-keys.svelte';
	import Calibrate from './Calibrate.svelte';
	import Deck from './Deck.svelte';
	import { desk } from './desk.svelte';
	import Hearing from './Hearing.svelte';
	import Lane from './Lane.svelte';
	import Microphone from './Microphone.svelte';
	import { sectionNames, trackNames } from '../shared/names';
	import Perform from './Perform.svelte';
	import Prompter from './Prompter.svelte';
	import { promptRows } from './rows';
	import { runBeats } from './takes';
	import Takes from './Takes.svelte';
	import Where from './Where.svelte';

	const { t } = recordTexts;
	const { transport, view, intake } = studio;
	const p = $derived(studio.project);

	// once, whatever it reads
	onMount(() => studio.headphones.show());

	const sections = $derived(sectionNames(p.sections));
	const tracks = $derived(trackNames(p.tracks));
	const kind = $derived(p.tracks.find((x) => x.id === desk.trackId)?.kind ?? 'recording');

	// ---------------------------------------------------------------------------- the tune

	const parts = $derived(p.sections);
	const { tempo, meter, style } = $derived(p);
	const tunes = $derived(studio.tunes.all.map((tune) => tune.notes));
	/** Whose tune is sung in the part that is recorded: the person's, before one that was made up. */
	const tuneKind = $derived.by(() => {
		const { run } = view;
		const over = studio.tunes.all.filter((_, i) => !run || (i >= run.first && i <= run.last));
		return (
			(['own', 'sung', 'guide'] as const).find((from) => over.some((x) => x.from === from)) ?? null
		);
	});

	// ---------------------------------------------------------------------------- the stage

	const rows = $derived(promptRows({ sections: parts, tempo, meter, style }, studio.lyrics, tunes));
	/** What is recorded, or would be: the sections chosen, or a stretch that begins at the playhead. */
	const range = $derived.by(() => {
		const { punch, live, phase } = desk;
		const run = live || phase === 'storing' ? punch?.run : view.run;
		if (run && p.sections[run.last]) return runBeats(p, run);
		const bar = beatsPerBar(p.meter);
		// eight bars at a time, and the next eight when they are over
		const page = 8 * bar;
		const from = Math.floor(transport.at / page + 1e-6) * page;
		return { from, to: from + page };
	});
	/** Where it stands while nothing plays: where the recording will begin, or at a line in it. */
	const rest = $derived.by(() => {
		if (!view.run) return transport.at;
		const { from, to } = runBeats(p, view.run);
		return transport.at >= from && transport.at < to ? transport.at : from;
	});

	/** To a line of the song: outside what is chosen, the next recording begins there. */
	function goTo(beat: number) {
		if (desk.live) return;
		const chosen = view.run && runBeats(p, view.run);
		if (chosen && (beat < chosen.from || beat >= chosen.to)) view.selectRun(null);
		transport.seek(beat);
	}

	// a loop's rounds, counted as they turn
	let last = 0;
	$effect(() => {
		const { at } = transport;
		if (desk.phase === 'recording' && desk.punch?.loop && at < last - 1) desk.round++;
		last = at;
	});

	/** Beats left of the clicks: in the size of the room. */
	const count = $derived(desk.phase === 'counting' ? transport.countdown : null);

	const performing = $derived(desk.performing ? findTake(p, desk.performing) : null);
	$effect(() => {
		// the take was deleted, or its song closed
		if (desk.performing && studio.ready && !performing) desk.performing = null;
	});

	// ---------------------------------------------------------------------------- keys and files

	function keys(e: KeyboardEvent) {
		if (e.repeat || typesIn(e.target) || document.querySelector('dialog[open]')) return;
		const stops = desk.live && (matches(e, 'space', false) || matches(e, 'escape', false));
		if (!stops && !(matches(e, 'r', false) && !performing)) return;
		// before the page's own keys: the space bar would stop the song under the recorder
		e.preventDefault();
		e.stopPropagation();
		void desk.toggle();
	}

	// not in an effect: it reads the list it adds to
	onMount(() =>
		showKeys('record', [
			{ keys: 'r', text: () => t('deck.record') },
			{ keys: 'space', text: () => t('deck.stop') }
		])
	);

	let over = $state(0);
	const files = (e: DragEvent) => !!e.dataTransfer?.types.includes('Files');

	const news = $derived(
		desk.phase === 'counting'
			? t('live.counting')
			: desk.phase === 'recording'
				? t('live.recording')
				: desk.phase === 'idle' && intake.last
					? t('news.kept')
					: ''
	);
</script>

<svelte:window onkeydowncapture={keys} />

<div
	class="record"
	role="region"
	aria-label={t('title')}
	ondragenter={(e) => {
		if (!files(e)) return;
		e.preventDefault();
		over++;
	}}
	ondragover={(e) => {
		if (files(e)) e.preventDefault();
	}}
	ondragleave={(e) => {
		if (files(e)) over = Math.max(0, over - 1);
	}}
	ondrop={(e) => {
		over = 0;
		// a whole song is opened, whichever tab is shown
		if (!files(e) || [...e.dataTransfer!.files].some(isSongFile)) return;
		e.preventDefault();
		if (studio.canEdit && !desk.live) void bring(e.dataTransfer!.files, desk.place);
	}}
>
	{#if performing}
		{#key performing.take.id}
			<Perform track={performing.track} clip={performing.clip} take={performing.take} />
		{/key}
	{:else}
		<div class="desk">
			<div class="main">
				<section class={['panel stage', { live: desk.live }]}>
					<Where {sections} {tracks} {kind} />
					<div class="room">
						{#if rows.length}
							<Prompter
								{rows}
								names={sections}
								{rest}
								playing={transport.playing && desk.phase !== 'counting'}
								onseek={goTo}
							/>
						{:else if !desk.live}
							<Empty title={t('empty.title')} icon="note" small level={3}>
								{t('empty.text')}
								{#snippet actions()}
									<button type="button" onclick={() => view.setTab('song')}>
										{t('empty.song')}
									</button>
								{/snippet}
							</Empty>
						{/if}
						{#if count !== null}
							<div class="count" aria-hidden="true">{count}</div>
						{/if}
					</div>
					<Lane {...range} names={sections} trackId={desk.trackId} {kind} />
				</section>
				<section class="panel takes">
					<Takes {tracks} />
				</section>
				<section class={['panel foot', { live: desk.live }]}>
					<Deck />
				</section>
			</div>
			<aside class="side" data-keep-scroll="side">
				<div class="panel module"><Microphone /></div>
				<div class="panel module"><Hearing {tracks} {tuneKind} /></div>
			</aside>
		</div>
	{/if}
	{#if over > 0}
		<div class="dropping" aria-hidden="true">
			<Icon name="upload" size={34} />
			<p>{t('import.dropHere')}</p>
			<span>{t('import.dropWhat')}</span>
		</div>
	{/if}
	<span class="sr-only" role="status">{news}</span>
</div>

<Calibrate />

<style>
	.record {
		position: relative;
		height: 100%;
		min-height: 0;
		padding: 12px;
	}
	.desk {
		display: grid;
		grid-template-columns: minmax(0, 1fr) 320px;
		gap: 12px;
		height: 100%;
		min-height: 0;
	}
	/* the takes get what they ask for once three lines of words have their room */
	.main {
		--air: 38px;
		--where: 52px;
		--lane: 74px;

		display: grid;
		grid-template-rows: minmax(auto, 1fr) minmax(46px, auto) auto;
		gap: 12px;
		min-height: 0;
		min-width: 0;
		container-type: inline-size;
	}
	.panel {
		padding: 0;
		border-radius: var(--desk-radius);
	}
	.stage {
		/* the words grow with the card, not with what is above or under it: they stay as they are when
		   the recording begins */
		--words: clamp(1.55rem, min(2.55cqi, 3.6vh), 2.7rem);
		--row: calc(47px + 1.35 * var(--words));

		display: flex;
		flex-direction: column;
		/* where it is, a section's name and three lines, the lane */
		min-height: calc(var(--where) + 2px + 3 * var(--row) + var(--air) + var(--lane));
		overflow: hidden;
		transition: border-color 0.15s;
	}
	.stage.live,
	.foot.live {
		border-color: var(--record);
	}
	.room {
		position: relative;
		flex: 1;
		min-height: 0;
	}
	.count {
		position: absolute;
		top: 50%;
		right: 40px;
		display: grid;
		place-items: center;
		width: 190px;
		height: 190px;
		margin-top: -95px;
		border: 1px solid var(--record);
		border-radius: 50%;
		background: var(--bg);
		font-family: var(--lcd);
		font-size: 7.5rem;
		font-weight: 800;
		line-height: 1;
		color: var(--record);
	}
	.takes {
		display: flex;
		flex-direction: column;
		max-height: 36vh;
		min-height: 0;
		overflow: hidden;
	}
	.takes > :global(section) {
		flex: 1;
	}
	.side {
		display: flex;
		flex-direction: column;
		gap: 12px;
		min-height: 0;
		overflow-y: auto;
		scrollbar-width: thin;
		scrollbar-color: var(--line-2) transparent;
	}
	.module {
		flex: none;
		padding: 12px 18px 16px;
	}
	.dropping {
		position: absolute;
		inset: 12px;
		z-index: 5;
		display: grid;
		place-content: center;
		justify-items: center;
		gap: 8px;
		border: 2px dashed var(--signal);
		border-radius: var(--desk-radius);
		background: rgba(9, 9, 11, 0.9);
		color: var(--muted);
		pointer-events: none;
	}
	.dropping > :global(svg) {
		color: var(--signal);
	}
	.dropping p {
		font-family: var(--display);
		font-size: 1.2rem;
		font-weight: 650;
		color: var(--text);
	}
	@media (max-height: 820px) {
		.takes {
			max-height: 31vh;
		}
		.main {
			--air: 30px;
			--where: 46px;
			--lane: 46px;

			gap: 10px;
		}
	}
	@media (max-width: 1180px) {
		.desk {
			grid-template-columns: minmax(0, 1fr) 282px;
			gap: 10px;
		}
		.record {
			padding: 10px;
		}
		.module {
			padding: 10px 14px 14px;
		}
		.count {
			right: 20px;
			width: 140px;
			height: 140px;
			margin-top: -70px;
			font-size: 5.4rem;
		}
	}
</style>
