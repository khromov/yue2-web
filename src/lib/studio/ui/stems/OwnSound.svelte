<!--
	For what the person brought in themselves: a file's tempo, a recording's time and notes, the
	instrument that plays MIDI, and the way from any of them to a stem the studio plays.
-->
<script lang="ts">
	import { INSTRUMENT_IDS, instrumentId } from '../../audio/instruments';
	import { commonTexts } from '../../i18n/common';
	import { stemsTexts } from '../../i18n/stems';
	import type { Clip, Take, Track } from '../../model';
	import { studio } from '../../state/studio.svelte';
	import Icon from '../kit/Icon.svelte';
	import { desk } from '../record/desk.svelte';
	import { fitAgain } from '../shared/bring.svelte';
	import JobCard from './JobCard.svelte';

	let { track, clip, take }: { track: Track; clip: Clip; take: Take } = $props();

	const { t } = stemsTexts;
	const { t: c } = commonTexts;
	const type = $derived(take.origin.type);
	/** Beats are no tune for anybody else. */
	const isDrums = $derived(take.origin.type === 'midi' && take.origin.instrument === 'drums');
	const job = $derived(studio.queue.jobFor({ takeId: take.id }));
	const locked = $derived(!studio.canEdit);
</script>

{#if type === 'midi' && take.origin.type === 'midi'}
	<div>
		<label for="instrument">{t('own.instrument')}</label>
		<select
			id="instrument"
			disabled={locked}
			value={instrumentId(take.origin.instrument)}
			onchange={(e) => studio.edits.setInstrument(take.id, e.currentTarget.value)}
		>
			{#each INSTRUMENT_IDS as id (id)}
				<option value={id}>{c(`instrument.${id}`)}</option>
			{/each}
		</select>
	</div>
{/if}

{#if job}
	<JobCard {job} />
{:else if type === 'import'}
	<button
		type="button"
		class="small wide"
		disabled={locked}
		onclick={() => fitAgain(track, clip, take)}
	>
		<Icon name="metronome" size={15} />
		{t('own.fit')}
	</button>
{/if}

{#if track.kind !== 'drums' && !isDrums}
	<div class="as">
		<p>{t('own.asNote')}</p>
		<button type="button" class="wide" onclick={() => desk.perform(take.id)}>
			<Icon name="make" size={17} />
			{c('aiStem')}
		</button>
	</div>
{/if}

<style>
	select {
		padding: 7px 34px 7px 10px;
		font-size: 0.84rem;
	}
	.wide {
		display: flex;
		align-items: center;
		justify-content: center;
		gap: 8px;
		width: 100%;
	}
	.as {
		display: grid;
		gap: 8px;
	}
	p {
		font-size: 0.78rem;
		line-height: 1.5;
		color: var(--muted);
	}
</style>
