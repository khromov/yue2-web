<!--
	While another take is listened to: which one, and whether the song has it. Without this it is taken
	for the song. In the panel of Stems, and as a bar under the other tabs.
-->
<script lang="ts">
	import { commonTexts } from '../../i18n/common';
	import { stemsTexts } from '../../i18n/stems';
	import { studio } from '../../state/studio.svelte';
	import { placeName, trackNames } from '../shared/names';
	import { hearing } from './heard-now.svelte';

	let { bar = false }: { bar?: boolean } = $props();

	const { t } = stemsTexts;
	const { t: c } = commonTexts;

	const now = $derived(hearing.now);
	const place = $derived.by(() => {
		const { sections } = studio.project;
		if (!now) return '';
		return now.sectionIds.length === sections.length
			? t('panel.song')
			: placeName(sections, now.sectionIds);
	});
	const what = $derived(now?.track ? trackNames(studio.project.tracks)[now.track.id] : '');
</script>

<!-- one take heard by itself, with no other to choose, says it on its own key -->
{#if now && (now.count > 1 || !now.inSong)}
	<section class={{ foot: bar }} aria-label={t('hearing')}>
		<p role="status">
			<b>
				{now.track
					? t('hearing.what', { what, n: now.n, count: now.count })
					: t('hearing.band', { n: now.n, count: now.count })}
			</b>
			<span class={{ not: !now.inSong }}>
				{t(now.inSong ? 'hearing.inSong' : 'hearing.notInSong')}{place ? ` · ${place}` : ''}
			</span>
		</p>
		<div class="ways">
			<button
				type="button"
				class="small primary"
				disabled={!studio.canEdit}
				aria-disabled={now.inSong || undefined}
				onclick={() => {
					// it stays, so that the keyboard doesn't lose its place
					if (!now.inSong) void now.use();
				}}
			>
				{t('hearing.use')}
			</button>
			{#if now.next}
				<button
					type="button"
					class="small"
					onclick={() => now.next && void studio.transport.listen(now.next)}
				>
					{t('hearing.next')}
				</button>
			{/if}
			<button type="button" class="small ghost" onclick={() => studio.transport.stop()}>
				{c('stop')}
			</button>
		</div>
	</section>
{/if}

<style>
	section {
		display: grid;
		gap: 10px;
		padding: 12px 16px;
		border-top: 1px solid var(--line-2);
		background: var(--panel-2);
	}
	.foot {
		display: flex;
		align-items: center;
		gap: 16px;
		min-height: 46px;
		padding-block: 7px;
	}
	.foot p {
		display: flex;
		flex: 1;
		align-items: baseline;
		gap: 12px;
	}
	p {
		display: grid;
		gap: 1px;
		font-size: 0.8rem;
		line-height: 1.45;
		color: var(--muted);
	}
	b {
		font-size: 0.86rem;
		font-weight: 650;
		color: var(--text);
	}
	.not {
		color: var(--warn);
	}
	.primary[aria-disabled] {
		opacity: 0.45;
	}
	.ways {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
	}
</style>
