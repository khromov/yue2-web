<!-- A job where it matters: what it does now, how far it is, and the way to stop it. -->
<script lang="ts">
	import { commonTexts } from '../../i18n/common';
	import { studio } from '../../state/studio.svelte';
	import type { StudioJob } from '../../state/queue.svelte';
	import ProgressBar from '../kit/ProgressBar.svelte';
	import { jobLine, partText, shareOf, takeText } from '../shared/jobs';

	let { job }: { job: StudioJob } = $props();
	const { t: c } = commonTexts;
</script>

<div class="job">
	<ProgressBar
		label={jobLine(job, studio.queue)}
		text={partText(job)}
		value={job.status === 'waiting' ? 0 : shareOf(job) || null}
	/>
	<div class="foot">
		<span>
			{takeText(job)}
		</span>
		<button type="button" class="ghost small" onclick={() => studio.queue.cancel(job.id)}>
			{c('stop')}
		</button>
	</div>
</div>

<style>
	.job {
		display: grid;
		gap: 4px;
	}
	.foot {
		display: flex;
		align-items: center;
		justify-content: space-between;
		font-size: 0.78rem;
		color: var(--muted);
	}
	.foot button {
		margin-right: -9px;
	}
</style>
