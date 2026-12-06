<script lang="ts">
	import { app, type StageState } from './app.svelte';
	import { formatBytes, formatDuration } from './format';

	let now = $state(performance.now());
	$effect(() => {
		if (!app.busy) return;
		const id = setInterval(() => (now = performance.now()), 250);
		return () => clearInterval(id);
	});

	const run = $derived(app.run);
	const elapsed = $derived(run ? ((run.finished ? now : now) - run.startedAt) / 1000 : 0);
	let showLog = $state(false);

	function pct(s: StageState): number {
		if (s.status === 'done') return 100;
		return s.total > 0 ? Math.min(100, (100 * s.done) / s.total) : 0;
	}

	function detail(s: StageState): string {
		const secs = ((s.status === 'done' ? s.endedAt : now) - s.startedAt) / 1000;
		if (s.status === 'pending') return '';
		if (s.unit === 'bytes' && s.total > 0) {
			const rate = s.done / Math.max(secs, 0.001);
			const tail = s.status === 'active' && s.done < s.total ? ` · ${formatBytes(rate)}/s` : '';
			return `${formatBytes(s.done)} / ${formatBytes(s.total)}${tail}`;
		}
		if ((s.unit === 'tokens' || s.unit === 'evals' || s.unit === 'frames') && s.done > 0) {
			const rate = s.done / Math.max(secs, 0.001);
			if (s.unit === 'tokens') {
				const sec = s.stage === 'music' ? ` · ${(s.done / 25).toFixed(1)} s of music` : '';
				return `${s.done} tokens · ${rate.toFixed(1)}/s${sec} · up to ${s.total}`;
			}
			if (s.unit === 'evals') {
				const eta =
					s.status === 'active' ? ` · ~${formatDuration((s.total - s.done) / rate)} left` : '';
				return `${s.done} / ${s.total} · ${(secs / s.done).toFixed(2)} s each${eta}`;
			}
			return `${s.done} / ${s.total}`;
		}
		return s.status === 'done' && secs > 0.05 ? formatDuration(secs) : '';
	}
</script>

{#if run}
	<section class="panel runpanel" aria-live="polite" aria-label="Progress">
		<div class="row head">
			<h2>
				{#if !run.finished}
					{run.kind === 'plan' ? 'Writing the score' : 'Making the song'}…
				{:else if run.error}
					{run.error === 'Cancelled.' ? 'Stopped' : 'Something went wrong'}
				{:else}
					Done
				{/if}
			</h2>
			<span class="mono faint">{formatDuration(elapsed)}</span>
			{#if !run.finished}
				<button type="button" class="small danger" onclick={() => app.cancel()}>Cancel</button>
			{/if}
		</div>

		{#if run.error && run.error !== 'Cancelled.'}
			<div class="notice error">{run.error}</div>
		{/if}

		<ol class="stages">
			{#each run.stages as s (s.stage)}
				<li class={s.status}>
					<span class="dot" aria-hidden="true"></span>
					<div class="body">
						<div class="row line">
							<span class="name">{s.label}</span>
							<span class="detail mono">{detail(s)}</span>
						</div>
						{#if s.status === 'active'}
							{#if s.detail && s.detail !== s.label}<div class="sub faint">{s.detail}</div>{/if}
							<div class="bar" class:indeterminate={s.total === 0}>
								<span style:width="{pct(s)}%"></span>
							</div>
						{/if}
					</div>
				</li>
			{/each}
		</ol>

		{#if run.scoreText && (app.mode === 'simple' || run.kind === 'generate')}
			<details class="score-preview" open={!run.finished}>
				<summary class="faint">Score the model wrote</summary>
				<pre class="mono">{run.scoreText}</pre>
			</details>
		{/if}

		{#if run.log.length}
			<button type="button" class="ghost small" onclick={() => (showLog = !showLog)}>
				{showLog ? 'Hide' : 'Show'} log ({run.log.length})
			</button>
			{#if showLog}
				<pre class="log mono">{run.log.join('\n')}</pre>
			{/if}
		{/if}
	</section>
{/if}

<style>
	.runpanel {
		display: grid;
		gap: 12px;
	}
	.head {
		gap: 12px;
	}
	.head h2 {
		flex: 1;
	}
	.stages {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		gap: 2px;
	}
	.stages li {
		display: grid;
		grid-template-columns: 18px 1fr;
		gap: 10px;
		align-items: start;
		padding: 5px 0;
	}
	.dot {
		width: 10px;
		height: 10px;
		margin: 6px 4px;
		border-radius: 50%;
		border: 2px solid var(--line-2);
	}
	.active .dot {
		border-color: var(--accent);
		background: var(--accent);
		box-shadow: 0 0 0 4px rgba(255, 138, 91, 0.2);
	}
	.done .dot {
		border-color: var(--ok);
		background: var(--ok);
	}
	.pending .name {
		color: var(--faint);
	}
	.line {
		justify-content: space-between;
		gap: 8px;
	}
	.name {
		font-weight: 600;
		font-size: 0.9rem;
	}
	.detail {
		font-size: 0.75rem;
		color: var(--muted);
	}
	.sub {
		font-size: 0.75rem;
		margin: 1px 0 5px;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.bar {
		margin-top: 5px;
	}
	pre {
		margin: 6px 0 0;
		background: var(--bg-2);
		border: 1px solid var(--line);
		border-radius: var(--radius-s);
		padding: 10px;
		font-size: 0.75rem;
		max-height: 220px;
		overflow: auto;
		white-space: pre-wrap;
	}
	.score-preview summary {
		font-size: 0.82rem;
	}
</style>
