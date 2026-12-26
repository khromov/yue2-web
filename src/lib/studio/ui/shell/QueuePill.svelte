<!--
	What is being made, in every tab: the job at work in words and how far it is, how many wait, and
	whether something didn't work. Opens the list of them all.
-->
<script lang="ts">
	import { shellTexts } from '../../i18n/shell';
	import { studio } from '../../state/studio.svelte';
	import Icon from '../kit/Icon.svelte';
	import IconButton from '../kit/IconButton.svelte';
	import Popover from '../kit/Popover.svelte';
	import { frame } from './frame.svelte';
	import { jobLine, jobTitle, partText, shareOf } from '../shared/jobs';
	import QueueList from './QueueList.svelte';

	const { t } = shellTexts;
	const { queue } = studio;

	/** The one shown: at work on the GPU, else listening, else first in line. */
	const job = $derived(queue.running ?? queue.listening ?? queue.waiting[0] ?? null);
	const others = $derived(queue.waiting.filter((j) => j !== job).length);
	const failed = $derived(queue.failed.length);

	const line = $derived(job ? jobLine(job, queue) : '');
	const figure = $derived(job ? partText(job) : '');
	const title = $derived(job ? jobTitle(job, studio.project) : '');

	/** What the list has in it. */
	const heading = $derived.by(() => {
		if (job || !queue.jobs.length) return t('queue');
		return t(failed === queue.jobs.length ? 'queue.failed' : 'queue.made');
	});
</script>

<Popover label={heading} bind:open={frame.queue} align="end" padded={false}>
	{#snippet trigger(props)}
		{#if job}
			<button
				{...props}
				type="button"
				class="pill"
				aria-label={[t('queue'), title, line, figure].filter(Boolean).join(', ')}
				{title}
			>
				<span class="words" aria-hidden="true">
					<span class="title">{title}</span>
					<span class="doing">{line}</span>
				</span>
				<span class="right" aria-hidden="true">
					<span class="figure">{figure}</span>
					{#if failed}
						<span class="more bad"><Icon name="error" size={12} />{failed}</span>
					{:else if others}
						<span class="more">{t('queue.waits', { count: others })}</span>
					{/if}
				</span>
				<span class="track" aria-hidden="true">
					<i style:width={`${job.status === 'running' ? shareOf(job) * 100 : 0}%`}></i>
				</span>
			</button>
		{:else if failed}
			<button {...props} type="button" class="pill failed">
				<Icon name="error" size={16} />
				<span>
					{failed === 1 ? t('queue.failed') : t('queue.failedMany', { count: failed })}
				</span>
			</button>
		{:else}
			<IconButton {...props} icon="queue" label={t('queue.idle')} />
		{/if}
	{/snippet}
	<QueueList {heading} />
</Popover>

<style>
	.pill {
		position: relative;
		display: flex;
		align-items: center;
		gap: 12px;
		width: 264px;
		height: 42px;
		padding: 0 12px;
		overflow: hidden;
		border-radius: 10px;
		text-align: left;
	}
	.words {
		flex: 1;
		display: grid;
		min-width: 0;
		line-height: 1.3;
	}
	.title,
	.doing {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.title {
		font-size: 0.8rem;
	}
	.doing {
		font-size: 0.72rem;
		font-weight: 450;
		color: var(--muted);
	}
	.right {
		flex: none;
		display: grid;
		justify-items: end;
		line-height: 1.3;
	}
	.figure {
		font-family: var(--mono);
		font-size: 0.78rem;
		font-weight: 500;
		font-variant-numeric: tabular-nums;
	}
	.more {
		display: flex;
		align-items: center;
		gap: 3px;
		font-size: 0.72rem;
		font-weight: 450;
		color: var(--faint);
	}
	.bad {
		color: var(--err);
	}
	.track {
		position: absolute;
		inset: auto 0 0;
		height: 3px;
		background: var(--line-2);
	}
	.track i {
		display: block;
		height: 100%;
		background: var(--signal);
		transition: width 0.25s linear;
	}
	.failed {
		width: auto;
		gap: 8px;
		font-size: 0.8rem;
	}
	.failed :global(svg) {
		color: var(--err);
	}
	@media (max-width: 1240px) {
		.pill {
			width: 196px;
			gap: 8px;
			padding: 0 10px;
		}
		.failed {
			width: auto;
		}
	}
</style>
