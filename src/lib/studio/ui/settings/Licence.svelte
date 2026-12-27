<!-- A licence as its authors state it, what it means, and where they say so. -->
<script lang="ts">
	import { settingsTexts } from '../../i18n/settings';
	import Icon from '../kit/Icon.svelte';
	import Out from './Out.svelte';
	import { readLicence } from './licence';

	let {
		of,
		text,
		page,
		note
	}: {
		/** Whose it is. */
		of: string;
		/** As the catalogue has it. */
		text: string;
		/** The authors' own page. */
		page: string;
		/** What they add. */
		note?: string;
	} = $props();

	const { t } = settingsTexts;
	const licence = $derived(readLicence(text));
</script>

<div class="licence">
	<p class="line">
		{#if licence.kind === 'named'}
			{[
				t('licence.label', { name: licence.name }),
				...(licence.nonCommercial ? [t('licence.nonCommercial')] : [])
			].join(' · ')}
		{:else}
			{t(licence.kind === 'none' ? 'licence.none' : 'licence.unclear')}
		{/if}
		<span class="page">
			<Out href={page} label="{t('licence.page')}: {of}">
				{t('licence.page')}<Icon name="external" size={12} />
			</Out>
		</span>
	</p>
	{#each licence.quotes as quote (quote)}<blockquote lang="en">“{quote}”</blockquote>{/each}
	{#if note}<p>{note}</p>{/if}
</div>

<style>
	.licence {
		display: grid;
		gap: 4px;
		font-size: 0.76rem;
		line-height: 1.5;
		color: var(--faint);
	}
	.line {
		display: flex;
		flex-wrap: wrap;
		gap: 0 10px;
	}
	.page {
		color: var(--muted);
		white-space: nowrap;
	}
	.page :global(svg) {
		display: inline-block;
		margin-left: 4px;
		vertical-align: -1px;
	}
	blockquote {
		max-width: 74ch;
		margin: 0;
		padding-left: 10px;
		border-left: 1px solid var(--line-2);
		color: var(--muted);
	}
</style>
