<!-- The lanes before there are any: what will be here and the key for it, or how far the first song is. -->
<script lang="ts">
	import { formatBytes } from '../../../ui/format';
	import { commonTexts } from '../../i18n/common';
	import { stemsTexts } from '../../i18n/stems';
	import type { StudioJob } from '../../state/queue.svelte';
	import { studio } from '../../state/studio.svelte';
	import { errorText, refusalText, wayText } from '../../state/texts';
	import Empty from '../kit/Empty.svelte';
	import Icon from '../kit/Icon.svelte';
	import { toldHere } from '../shell/told-here.svelte';
	import { groupFor, openSettings } from '../settings/go.svelte';
	import AddTrack from './AddTrack.svelte';
	import JobCard from './JobCard.svelte';

	let { job, onfiles }: { job: StudioJob | null; onfiles: (files: File[]) => void } = $props();

	const { t } = stemsTexts;
	const { t: c } = commonTexts;
	const why = $derived(studio.queue.whyNot(studio.queue.songOrder()));
	const bytes = $derived(studio.setup.downloads?.total ?? 0);
	const failed = $derived(
		studio.queue.failed.findLast((j) => j.projectId === studio.project.id && j.kind === 'song')
	);
	toldHere(() => failed);
</script>

<div class="none">
	{#if job}
		<div class="making">
			<h2>{t('first.making')}</h2>
			<p>{t('first.meanwhile')}</p>
			<JobCard {job} />
		</div>
	{:else}
		<Empty title={t('first.title')} icon="stems">
			{#if failed}
				<p class="failed">
					<Icon name="error" size={16} />
					{failed.error
						? errorText(failed.error)
						: failed.refusal
							? refusalText(failed.refusal)
							: ''}
				</p>
			{:else}
				{studio.setup.canSplit ? t('first.text') : t('first.textWhole')}
			{/if}
			{#snippet actions()}
				<button
					type="button"
					class="primary"
					disabled={why !== null}
					onclick={() => (failed ? studio.queue.retry(failed.id) : studio.queue.makeSong())}
				>
					<Icon name="make" size={17} />
					{failed ? t('first.again') : c('make.song')}
				</button>
				{#if failed?.error?.ways.includes('settings')}
					<button type="button" onclick={() => openSettings(groupFor(failed.error?.code))}>
						{wayText('settings')}
					</button>
				{:else}
					<AddTrack {onfiles} />
				{/if}
			{/snippet}
		</Empty>
		{#if why}
			<p class="note">{refusalText(why)}</p>
		{:else if bytes}
			<p class="note">{t('first.download', { size: formatBytes(bytes) })}</p>
		{/if}
	{/if}
</div>

<style>
	.none {
		display: grid;
		align-content: center;
		justify-items: center;
		height: 100%;
		padding: 24px;
		overflow: auto;
	}
	.none :global(.empty) {
		margin: 0 auto;
		padding: 0;
	}
	.none :global(.actions button) {
		display: inline-flex;
		align-items: center;
		gap: 8px;
		min-height: 38px;
		font-size: 0.86rem;
	}
	.failed {
		display: inline-flex;
		gap: 8px;
		text-align: left;
		color: var(--text);
	}
	.failed :global(svg) {
		flex: none;
		margin-top: 4px;
		color: var(--err);
	}
	.note {
		max-width: 460px;
		margin-top: 18px;
		font-size: 0.8rem;
		text-align: center;
		color: var(--faint);
	}
	.making {
		display: grid;
		gap: 10px;
		width: min(420px, 100%);
	}
	.making h2 {
		font-size: 1.3rem;
	}
	.making p {
		margin-bottom: 10px;
		font-size: 0.9rem;
		color: var(--muted);
	}
</style>
