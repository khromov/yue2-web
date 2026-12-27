<!--
	Which tags of the style line shall be heard more than the others, and how much: beside the field's
	name, in words, so that the line itself stays a line of text.
-->
<script lang="ts">
	import { songTexts } from '../../i18n/song';
	import { MORE, MOST_STRONG, tagWeights, type TagWeight } from '../../make/strong-tags';
	import { studio } from '../../state/studio.svelte';
	import Icon from '../kit/Icon.svelte';
	import Popover from '../kit/Popover.svelte';
	import Segmented from '../kit/Segmented.svelte';

	const { t } = songTexts;
	const CHOICES = [
		{ value: 0, label: 'tags.usual' },
		{ value: MORE, label: 'tags.on' }
	] as const;

	const tags = $derived(tagWeights(studio.project));
	const strong = $derived(tags.filter((s) => s.weight > 0));
	const full = $derived(strong.length >= MOST_STRONG);
	const summary = $derived(strong.map(({ tag }) => t('tags.more', { tag })).join(', '));
	const most = $derived(t('tags.most', { most: MOST_STRONG }));
</script>

{#if tags.length}
	<Popover label={t('tags.title')} align="end">
		{#snippet trigger(props)}
			<button
				type="button"
				class={['open', { some: strong.length }]}
				title={summary || undefined}
				{...props}
			>
				<span>{summary || t('tags.title')}</span>
				<Icon name="down" size={14} />
			</button>
		{/snippet}
		<div class="tags">
			<p>{t('tags.what')}</p>
			<ul>
				{#each tags as { tag, weight } (tag)}
					<li>
						<span aria-hidden="true">{tag}</span>
						<Segmented
							label={tag}
							size="s"
							options={CHOICES.map(({ value, label }) => ({
								value,
								label: t(label),
								disabled: value > 0 && !weight && full,
								note: value > 0 && !weight && full ? most : undefined
							}))}
							value={weight ? MORE : 0}
							disabled={!studio.canEdit}
							onchange={(to: TagWeight) => studio.edits.setTagStrength(tag, to)}
						/>
					</li>
				{/each}
			</ul>
			<!-- there before it says anything, so that it is read out when it does -->
			<p class="most" role="status">{full ? most : ''}</p>
		</div>
	</Popover>
{/if}

<style>
	.open {
		display: inline-flex;
		align-items: center;
		gap: 5px;
		min-width: 0;
		height: 24px;
		padding: 0 7px 0 9px;
		border-color: transparent;
		border-radius: 6px;
		background: none;
		box-shadow: none;
		font-size: 0.78rem;
		font-weight: 500;
		color: var(--muted);
	}
	.open.some {
		color: var(--text);
	}
	.open:hover:not(:disabled) {
		border-color: transparent;
		background: var(--panel-3);
		color: var(--text);
	}
	.open span {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.open span::first-letter {
		text-transform: uppercase;
	}
	.open :global(svg) {
		flex: none;
		color: var(--muted);
	}
	.tags {
		width: 386px;
	}
	.tags p {
		margin: 0;
		font-size: 0.82rem;
		line-height: 1.5;
		color: var(--muted);
	}
	ul {
		display: grid;
		gap: 6px;
		margin: 12px 0 0;
		padding: 0;
		list-style: none;
	}
	li {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 14px;
		font-size: 0.86rem;
	}
	li > span {
		min-width: 0;
		overflow-wrap: anywhere;
	}
	li :global(.row) {
		flex: none;
	}
	/* empty it has no room, but is there for a screen reader to watch */
	.most:not(:empty) {
		margin-top: 12px;
	}
</style>
