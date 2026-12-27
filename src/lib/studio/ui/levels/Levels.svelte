<!--
	The Levels tab: a mixing desk. A strip for every track, the whole song at the end, and under the
	line what a section needs of its own. Between its two ends, which stay in view, the strips scroll.

	Fills the height it is given, down to where a fader would be too short to be moved well.
-->
<script lang="ts">
	import { onDestroy, onMount, untrack } from 'svelte';
	import { levelsTexts } from '../../i18n/levels';
	import { studio } from '../../state/studio.svelte';
	import Empty from '../kit/Empty.svelte';
	import { platform } from '../kit/platform.svelte';
	import { sectionNames, trackNames } from '../shared/names';
	import { showKeys } from '../shell/tab-keys.svelte';
	import { desk } from './desk.svelte';
	import Master from './Master.svelte';
	import Side from './Side.svelte';
	import Strip from './Strip.svelte';

	const { t } = levelsTexts;
	const { view, transport, queue } = studio;

	const project = $derived(desk.shown);
	const names = $derived(trackNames(project.tracks));
	const sections = $derived.by(() => {
		const words = sectionNames(project.sections);
		return project.sections.map(({ id }, i) => ({ id, name: words[i] }));
	});
	/** The one selected; without any, the one that is heard. */
	const sectionId = $derived(view.section?.id ?? transport.sectionId);
	const rows = $derived(
		desk.allSections ? sections : sections.filter((section) => section.id === sectionId)
	);
	const disabled = $derived(!studio.canEdit || desk.before);
	const making = $derived(queue.jobs.some((job) => job.active && job.kind !== 'notes'));

	$effect(platform.look);
	$effect(() => {
		void studio.project;
		// it looks at more than that, and changes some of it
		untrack(() => desk.follow());
	});

	// "Before": the levels from then are heard for as long as they are shown
	$effect(() => {
		if (desk.before) return transport.hearThrough(desk.asBefore);
	});
	onDestroy(() => (desk.before = false));

	onMount(() =>
		showKeys('levels', [
			{ keys: 'm', text: () => t('keys.mute') },
			{ keys: 's', text: () => t('keys.solo') }
		])
	);
</script>

<div class="levels" data-keep-scroll="desk">
	<h2 class="sr-only">{t('title')}</h2>
	{#if project.tracks.length}
		<div
			class={['desk', { before: desk.before, all: desk.allSections }]}
			style:--n={project.tracks.length}
			style:--rows={rows.length}
			role="group"
			aria-label={t('desk')}
		>
			<Side {sections} {sectionId} {names} />
			{#each project.tracks as track, i (track.id)}
				<div class="place" style:grid-column={i + 2}>
					<Strip {track} name={names[track.id]} {project} sections={rows} {sectionId} {disabled} />
				</div>
			{/each}
			<div class="plate" style:grid-column={project.tracks.length + 2}></div>
			<Master {project} sections={rows} {sectionId} {disabled} />
		</div>
	{:else}
		<Empty title={t('empty.title')} icon="levels" level={3}>
			{making ? t('empty.making') : t('empty.text')}
			{#snippet actions()}
				<button type="button" onclick={() => view.setTab('stems')}>{t('empty.stems')}</button>
				{#if !making}
					<button type="button" onclick={() => view.setTab('record')}>{t('empty.record')}</button>
				{/if}
			{/snippet}
		</Empty>
	{/if}
</div>

<style>
	.levels {
		--side: 196px;
		--master: 156px;
		--strip: 98px;
		display: grid;
		height: 100%;
		min-height: 0;
		overflow: auto;
		/* the strips scroll in it, whatever it stands in: they never make that wider */
		contain: inline-size;
		background: var(--bg);
		/* what has the focus is not left under the two ends */
		scroll-padding-inline: calc(var(--side) + 8px) calc(var(--master) + 8px);
	}
	.desk {
		display: grid;
		/* the song's own fader always at the end, a plain plate before it where strips are few */
		grid-template-columns:
			var(--side) repeat(var(--n), minmax(var(--strip), 196px)) minmax(0, 1fr)
			var(--master);
		grid-template-rows: auto auto auto minmax(180px, 1fr) auto clamp(84px, 13vh, 116px) auto;
		min-width: calc(var(--side) + var(--n) * var(--strip) + var(--master));
		min-height: 100%;
	}
	.desk.all {
		grid-template-rows: auto auto auto minmax(180px, 1fr) auto repeat(var(--rows), auto);
	}
	.place {
		display: grid;
		grid-row: 1 / -1;
		grid-template-rows: subgrid;
		min-width: 0;
	}

	.plate {
		grid-row: 1 / 6;
		border-bottom: 1px solid var(--line-2);
		/* the line lies on the first row under it */
		margin-bottom: -1px;
	}

	/* a fader that isn't held glides to its new place, as one with a motor does */
	.desk :global(.slider:not(.holding) .cap) {
		transition: bottom 0.18s var(--ease-out);
	}
	/* its neighbours are close */
	.desk :global(.slider:focus-visible) {
		outline-offset: -1px;
	}
	@media (prefers-reduced-motion: reduce) {
		.desk :global(.slider:not(.holding) .cap) {
			transition: none;
		}
	}

	@media (max-width: 1100px) {
		.levels {
			--side: 184px;
			--master: 144px;
		}
	}
</style>
