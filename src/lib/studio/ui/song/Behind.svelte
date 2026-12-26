<!--
	A stem the person chose themselves that still has what its section was before: the band's new takes
	leave it alone, so it is theirs to say what becomes of it. One at a time.
-->
<script lang="ts">
	import { songTexts } from '../../i18n/song';
	import { studio } from '../../state/studio.svelte';
	import { staleText } from '../../state/texts';
	import Icon from '../kit/Icon.svelte';
	import { sectionName, trackNames } from '../shared/names';
	import { acceptTake, type Behind } from './go';

	let { all }: { all: readonly Behind[] } = $props();

	const { t } = songTexts;
	const { edits, view } = studio;

	const p = $derived(studio.project);
	const first = $derived(all[0]);

	/** There its notes can be chosen: it may have been made from a recording. */
	function toStems() {
		view.selectClip(first.clip.id);
		view.setTab('stems');
	}
</script>

<div class="behind" role="group" aria-label={t('behind.label')} data-stem={first.track.kind}>
	<p class="what">
		<Icon name="stem-{first.track.kind}" size={16} />
		<b>
			{t('behind.title', {
				stem: trackNames(p.tracks)[first.track.id],
				name: sectionName(p.sections, first.index)
			})}
		</b>
	</p>
	<p>{t('behind.text', { what: first.reasons.map(staleText).join(', ') })}</p>
	{#if studio.canEdit}
		<div class="ways">
			{#if first.fresh}
				{@const { clip, fresh } = first}
				<button
					type="button"
					class="small"
					onclick={() => void edits.chooseTake(clip.id, fresh.id)}
				>
					{t('behind.fresh')}
				</button>
			{/if}
			<button type="button" class="small" title={t('behind.againNote')} onclick={toStems}>
				{t('behind.again')}
			</button>
			<button
				type="button"
				class="small"
				onclick={() => studio.edit('take.choose', (q) => acceptTake(q, first.clip.id))}
			>
				{t('behind.keep')}
			</button>
		</div>
	{/if}
	{#if all.length > 1}<p>{t('behind.more', { count: all.length - 1 })}</p>{/if}
</div>

<style>
	.behind {
		display: grid;
		gap: 7px;
		padding: 10px 12px;
		border: 1px solid var(--line-2);
		border-radius: 10px;
		font-size: 0.8rem;
		line-height: 1.45;
		color: var(--muted);
	}
	.what {
		display: flex;
		align-items: center;
		gap: 8px;
		color: var(--text);
	}
	.what :global(svg) {
		flex: none;
		color: var(--stem-text);
	}
	.ways {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
	}
</style>
