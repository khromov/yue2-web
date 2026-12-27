<!--
	One job: what it makes, its steps with the one at work spelled out, and what can be done about it.
	One that didn't work says why, and what helps.
-->
<script lang="ts">
	import { createSubscriber } from 'svelte/reactivity';
	import { formatDuration } from '../../../ui/format';
	import { commonTexts } from '../../i18n/common';
	import { shellTexts } from '../../i18n/shell';
	import { fractionOf } from '../../state/progress';
	import type { StudioJob } from '../../state/queue.svelte';
	import { studio } from '../../state/studio.svelte';
	import { notInPlaceText, stepText, wayText } from '../../state/texts';
	import Icon from '../kit/Icon.svelte';
	import IconButton from '../kit/IconButton.svelte';
	import ProgressBar from '../kit/ProgressBar.svelte';
	import { takeWay } from './frame.svelte';
	import { songName } from '../shared/names';
	import {
		amountText,
		doingText,
		jobLine,
		jobTitle,
		takeText,
		waysOf,
		whyText
	} from '../shared/jobs';

	let { job }: { job: StudioJob } = $props();

	const { t } = shellTexts;
	const { queue } = studio;

	const title = $derived(jobTitle(job, studio.project));
	const step = $derived(job.step);
	const ways = $derived(waysOf(job));
	/** From 1, among all that wait. */
	const placeInLine = $derived(queue.waiting.indexOf(job) + 1);

	const everySecond = createSubscriber((tick) => {
		const timer = setInterval(tick, 1000);
		return () => clearInterval(timer);
	});
	/** Ticks once a second while it is at work. */
	const now = $derived.by(() => {
		if (job.status === 'running') everySecond();
		return Date.now();
	});
	/** Whose it is, how it goes, how long it has taken. */
	const about = $derived.by(() => {
		const line = [];
		if (job.projectId !== studio.project.id)
			line.push(t('queue.otherSong', { name: songName({ name: job.projectName }) }));
		const took = (until: number) => formatDuration(Math.max(0, until - job.startedAt) / 1000);
		switch (job.status) {
			case 'waiting':
				// several of them are numbered, the first as well
				line.push(
					queue.waiting.length > 1 && !queue.heldByQuickSong
						? t('queue.place', { place: placeInLine })
						: jobLine(job, queue)
				);
				break;
			case 'running':
				if (takeText(job)) line.push(takeText(job));
				line.push(t('queue.since', { time: took(now) }));
				break;
			case 'done':
				line.push(t('queue.took', { time: took(job.endedAt) }));
				break;
			case 'cancelled':
				line.push(t('queue.stopped'));
				break;
			case 'failed':
				line.push(t('queue.failed'));
		}
		return line.join(' · ');
	});
</script>

<div class="job">
	<header>
		<div class="what">
			<h3>{title}</h3>
			<p>
				{about}
			</p>
		</div>
		{#if job.active}
			<button
				type="button"
				class="small"
				aria-label={t(job.status === 'running' ? 'queue.stopWhat' : 'queue.cancelWhat', {
					what: title
				})}
				onclick={() => queue.cancel(job.id)}
			>
				{commonTexts.t(job.status === 'running' ? 'stop' : 'cancel')}
			</button>
		{:else}
			<IconButton
				icon="close"
				size="s"
				label={t('queue.dismissWhat', { what: title })}
				onclick={() => queue.dismiss(job.id)}
			/>
		{/if}
	</header>

	{#if job.status === 'running'}
		<ol>
			{#each job.progress.steps as s (s.id)}
				<li class={s.status}>
					<span class="mark">
						{#if s.status === 'done'}<Icon name="check" size={13} />{:else}<i></i>{/if}
					</span>
					<span class="step">
						{s.status === 'doing'
							? doingText(job.progress, s)
							: stepText({ id: s.id, doing: 'work' })}
					</span>
					{#if s.status === 'doing'}<span class="amount">{amountText(s)}</span>{/if}
				</li>
				{#if s.status === 'doing'}
					<li class="far">
						<ProgressBar thin label={doingText(job.progress, s)} value={fractionOf(s)} />
					</li>
				{/if}
			{/each}
		</ol>
	{/if}

	{#if job.notInPlace?.length}
		<p class="aside">
			{t('queue.byItself')}
			{job.notInPlace.map(notInPlaceText).join(' ')}
		</p>
	{/if}

	{#if job.status === 'failed'}
		<p class="why">
			<Icon name="error" size={16} />
			<span>
				{#if step}<b>{stepText({ id: step.id, doing: 'work' })}.</b>{/if}
				{whyText(job)}
			</span>
		</p>
		{#if ways.length}
			<div class="ways">
				{#each ways as way (way)}
					<button
						type="button"
						class="small"
						onclick={() => takeWay(way, () => queue.retry(job.id), job.error?.code ?? job.refusal)}
					>
						{wayText(way)}
					</button>
				{/each}
			</div>
		{/if}
		{#if job.error?.detail}
			<details>
				<summary class="disclose">{t('queue.details')}</summary>
				<p class="mono" lang="en">{job.error.detail}</p>
			</details>
		{/if}
	{:else if job.status === 'cancelled'}
		<div class="ways">
			<button type="button" class="small" onclick={() => queue.retry(job.id)}>
				{commonTexts.t('tryAgain')}
			</button>
		</div>
	{/if}
</div>

<style>
	header {
		display: flex;
		align-items: flex-start;
		justify-content: space-between;
		gap: 12px;
	}
	.what {
		min-width: 0;
	}
	h3 {
		font-size: 0.88rem;
		line-height: 1.35;
		overflow-wrap: anywhere;
	}
	header p {
		margin-top: 2px;
		font-size: 0.78rem;
		font-variant-numeric: tabular-nums;
		color: var(--muted);
	}
	header button {
		flex: none;
	}
	ol {
		display: grid;
		gap: 4px;
		margin: 10px 0 0;
		padding: 0;
		list-style: none;
		font-size: 0.82rem;
	}
	li {
		display: flex;
		align-items: center;
		gap: 9px;
		color: var(--faint);
	}
	.mark {
		display: grid;
		place-items: center;
		width: 14px;
		height: 18px;
		flex: none;
	}
	.mark i {
		width: 6px;
		height: 6px;
		border-radius: 50%;
		border: 1.5px solid currentColor;
	}
	.done {
		color: var(--muted);
	}
	.doing {
		color: var(--text);
	}
	.doing .mark i {
		width: 8px;
		height: 8px;
		border: 0;
		background: var(--signal);
	}
	.step {
		flex: 1;
	}
	.amount {
		font-family: var(--mono);
		font-size: 0.76rem;
		font-variant-numeric: tabular-nums;
		color: var(--muted);
	}
	.far {
		display: block;
		padding: 2px 0 5px 23px;
	}
	.aside {
		margin-top: 8px;
		font-size: 0.8rem;
		line-height: 1.5;
		color: var(--muted);
	}
	.why {
		display: flex;
		gap: 8px;
		margin-top: 8px;
		font-size: 0.84rem;
		line-height: 1.5;
	}
	.why :global(svg) {
		margin-top: 2px;
		color: var(--err);
	}
	.why b {
		font-weight: 600;
	}
	.ways {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
		margin-top: 10px;
	}
	details {
		margin-top: 10px;
		font-size: 0.78rem;
		color: var(--faint);
	}
	details p {
		margin-top: 6px;
		font-size: 0.74rem;
		overflow-wrap: anywhere;
		color: var(--muted);
	}
</style>
