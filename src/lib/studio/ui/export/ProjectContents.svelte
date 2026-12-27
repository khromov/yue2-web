<!-- What is in a project's file, and what it is for. -->
<script lang="ts">
	import { formatNumber } from '../../../i18n/i18n.svelte';
	import { exportTexts } from '../../i18n/export';
	import { studio } from '../../state/studio.svelte';

	const { t } = exportTexts;
	const p = $derived(studio.project);
	const takes = $derived(
		p.tracks.flatMap((track) => track.clips).reduce((sum, c) => sum + c.takes.length, 0)
	);
	const counts = $derived([
		{ id: 'sections', count: p.sections.length },
		{ id: 'stems', count: p.tracks.length },
		{ id: 'takes', count: takes },
		{ id: 'songs', count: p.songs.length }
	] as const);
</script>

<div class="contents">
	<dl>
		{#each counts as { id, count } (id)}
			<div>
				<dt>{t(`contents.${id}`, { count })}</dt>
				<dd class="lcd">{formatNumber(count)}</dd>
			</div>
		{/each}
	</dl>
	<p>{t('contents.what')}</p>
	<p>{t('contents.where')}</p>
</div>

<style>
	.contents {
		display: grid;
		gap: 12px;
	}
	dl {
		display: grid;
		grid-template-columns: repeat(4, minmax(0, 1fr));
		margin: 0 0 6px;
		border: 1px solid var(--line);
		border-radius: var(--desk-radius);
		background: var(--well);
	}
	dl div {
		display: flex;
		flex-direction: column-reverse;
		gap: 4px;
		padding: 18px 20px 16px;
	}
	dl div + div {
		border-left: 1px solid var(--line);
	}
	dt {
		font-size: 0.82rem;
		line-height: 1.4;
		color: var(--muted);
	}
	dd {
		margin: 0;
		font-size: 2.4rem;
		line-height: 1;
	}
	p {
		max-width: 68ch;
		font-size: 0.9rem;
		line-height: 1.6;
		color: var(--muted);
		text-wrap: pretty;
	}
</style>
