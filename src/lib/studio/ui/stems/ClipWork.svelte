<!-- What is being made for a clip, or for a place without one: how far it is, at its lower edge. -->
<script lang="ts">
	import type { StudioJob } from '../../state/queue.svelte';
	import ProgressBar from '../kit/ProgressBar.svelte';
	import { studio } from '../../state/studio.svelte';
	import { jobLine, partText, shareOf } from '../shared/jobs';

	let { job, width }: { job: StudioJob; width: number } = $props();

	const line = $derived(jobLine(job, studio.queue));
	const part = $derived(partText(job));
</script>

<div class="work">
	{#if width > 110}
		<span class="words">
			<span class="line">{line}</span>
			{#if part}<span class="part">{part}</span>{/if}
		</span>
	{:else if part && width > 40}
		<span class="words"><span class="part">{part}</span></span>
	{/if}
	<ProgressBar label={line} value={job.status === 'waiting' ? 0 : shareOf(job) || null} thin />
</div>

<style>
	.work {
		position: absolute;
		inset: auto 5px 4px;
		display: grid;
		gap: 3px;
		pointer-events: none;
	}
	.words {
		justify-self: start;
		display: flex;
		gap: 6px;
		max-width: 100%;
		padding: 1px 6px;
		border-radius: 5px;
		background: rgba(9, 9, 11, 0.88);
		font-size: 0.7rem;
		font-weight: 550;
		line-height: 1.5;
		color: var(--text);
	}
	.line {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.part {
		flex: none;
		font-family: var(--mono);
		font-variant-numeric: tabular-nums;
	}
</style>
