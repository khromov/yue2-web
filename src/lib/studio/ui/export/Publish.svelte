<!--
	What to know before the sound is given to others: which of it a model made, and what the models'
	licences allow, in the words that Settings has under their names.
-->
<script lang="ts">
	import { exportTexts } from '../../i18n/export';
	import { studio } from '../../state/studio.svelte';
	import type { Origins } from './origins';
	import { openSettings } from '../settings/go.svelte';
	import { trackNames } from '../shared/names';
	import { listed } from './parts';

	let { origins }: { origins: Origins } = $props();

	const { t } = exportTexts;
	const all = $derived(trackNames(studio.project.tracks));
	const names = (tracks: Origins['ai']) =>
		listed(
			tracks.map((x) => all[x.id]),
			5
		);
</script>

{#if origins.ai.length}
	<section>
		<h3>{t('publish')}</h3>
		<p>
			{t('publish.ai', { stems: names(origins.ai) })}
			{#if origins.own.length}{t('publish.own', { stems: names(origins.own) })}{/if}
			{t('publish.say')}
		</p>
		<p>
			{#if origins.nonCommercial}{t('publish.nonCommercial')}{/if}
			{#if origins.split}{t('publish.split')}{/if}
			<button type="button" onclick={() => openSettings('model')}>
				{t('publish.licences')}
			</button>
		</p>
	</section>
{/if}

<style>
	section {
		display: grid;
		gap: 6px;
		max-width: 82ch;
		margin-top: 10px;
		font-size: 0.82rem;
		line-height: 1.55;
		color: var(--muted);
	}
	h3 {
		font-size: 0.84rem;
	}
	p {
		text-wrap: pretty;
	}
	button,
	button:hover:not(:disabled) {
		padding: 0;
		border: 0;
		background: none;
		box-shadow: none;
		font-size: inherit;
		font-weight: 500;
		text-decoration: underline;
		text-decoration-color: var(--signal-line);
		text-underline-offset: 3px;
	}
	button:hover:not(:disabled) {
		text-decoration-color: var(--signal);
	}
</style>
