<!-- All that is made, waits or is over, in the pill's popover. -->
<script lang="ts">
	import { formatBytes } from '../../../ui/format';
	import { shellTexts } from '../../i18n/shell';
	import { studio } from '../../state/studio.svelte';
	import { refusalText } from '../../state/texts';
	import Icon from '../kit/Icon.svelte';
	import JobRow from './JobRow.svelte';

	let { heading }: { heading: string } = $props();

	const { t } = shellTexts;
	const { queue, setup } = studio;

	const active = $derived(queue.jobs.filter((j) => j.active));
	/** The newest first: what was just finished is what one looks for. */
	const over = $derived(queue.jobs.filter((j) => !j.active).toReversed());
	const ahead = $derived(setup.downloads?.total ?? 0);
	const quick = $derived(queue.heldByQuickSong || studio.gpu === 'quick');
</script>

<div class="list">
	<header>
		<h2>{heading}</h2>
		{#if queue.waiting.length > 1}
			<button type="button" class="ghost small" onclick={() => queue.cancelWaiting()}>
				{t('queue.cancelAll')}
			</button>
		{/if}
	</header>
	{#if quick}
		<p class="note"><Icon name="quick" size={16} />{t('queue.quick')}</p>
	{/if}
	{#if active.length}
		<ul>
			{#each active as job (job.id)}<li><JobRow {job} /></li>{/each}
		</ul>
	{:else if !over.length}
		<p class="idle">{t('queue.idleText')}</p>
		{#if setup.refusal}
			<p class="note"><Icon name="warning" size={16} />{refusalText(setup.refusal)}</p>
		{:else if ahead > 0}
			<p class="note">
				<Icon name="download" size={16} />{t('queue.download', { size: formatBytes(ahead) })}
			</p>
		{/if}
	{/if}
	{#if over.length}
		<ul class="over">
			{#each over as job (job.id)}<li><JobRow {job} /></li>{/each}
		</ul>
	{/if}
	{#if active.length || over.length > 1}
		<footer>
			<span>{active.length ? t('queue.leave') : ''}</span>
			{#if over.length > 1}
				<button type="button" class="ghost small" onclick={() => queue.dismissAll()}>
					{t('queue.clear')}
				</button>
			{/if}
		</footer>
	{/if}
</div>

<style>
	.list {
		width: 400px;
		max-width: 100%;
		padding: 16px 18px 14px;
	}
	header {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
		min-height: 28px;
		margin-bottom: 6px;
	}
	/* its words end where the keys below do */
	header button {
		margin-right: -10px;
	}
	h2 {
		font-size: 0.86rem;
	}
	ul {
		margin: 0;
		padding: 0;
		list-style: none;
	}
	li {
		padding: 12px 0;
		border-top: 1px solid var(--line-2);
	}
	.idle {
		font-size: 0.86rem;
		color: var(--muted);
	}
	.note {
		display: flex;
		gap: 9px;
		margin: 10px 0 12px;
		font-size: 0.82rem;
		line-height: 1.5;
		color: var(--muted);
	}
	.note :global(svg) {
		margin-top: 2px;
	}
	.idle + ul {
		margin-top: 12px;
	}
	footer {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
		padding-top: 10px;
		border-top: 1px solid var(--line-2);
		font-size: 0.76rem;
		color: var(--faint);
	}
</style>
