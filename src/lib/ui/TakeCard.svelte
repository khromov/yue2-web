<script lang="ts">
	import { ENGINES } from '../engines';
	import { MODELS, DECODERS } from '../yue2/models';
	import { app } from './app.svelte';
	import { formatDuration, formatMs, slug } from './format';
	import { statsOf } from './stats';
	import type { Take } from './takes-db';

	let { take }: { take: Take } = $props();

	const title = $derived(app.titleOf(take.request));
	const stats = $derived(statsOf(take));
	const url = $derived(app.wavUrl(take));
	const filename = $derived(`${slug(title)}-${take.lmSeed}-${take.seed}`);
	const parent = $derived(take.parent ? app.takes.find((t) => t.id === take.parent) : undefined);

	function downloadJson() {
		const replay = {
			model: take.selection,
			...take.request,
			abc: take.score,
			lm_seed: take.lmSeed,
			seed: take.seed,
			semantic_tokens: take.tokens.join(',')
		};
		const blob = new Blob([JSON.stringify(replay, null, 2)], { type: 'application/json' });
		const a = document.createElement('a');
		a.href = URL.createObjectURL(blob);
		a.download = `${filename}.json`;
		a.click();
		setTimeout(() => URL.revokeObjectURL(a.href), 1000);
	}
</script>

<article class="take panel">
	<header class="row">
		<div class="titles">
			<h3 class="title">{title}</h3>
			<p class="style faint">{take.request.style || 'No style line'}</p>
		</div>
		<span class="len mono">{formatDuration(take.seconds)}</span>
	</header>

	<audio controls preload="metadata" src={url}></audio>

	<div class="row chips">
		<span class="chip">{MODELS[take.selection.model].label}</span>
		<span class="chip">
			{ENGINES[take.selection.engine]?.label ?? take.selection.engine} · {take.selection.weights}
		</span>
		<span class="chip">{DECODERS[take.selection.decoder].label}</span>
		<span class="chip mono" title="Music seed · sound seed">{take.lmSeed} · {take.seed}</span>
		{#if take.truncated}<span class="chip warn" title="A stage hit its token budget">
				cut at the limit
			</span>{/if}
		{#if parent}<span class="chip">new take of “{app.titleOf(parent.request)}”</span>{/if}
	</div>

	<div class="row actions">
		<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- a blob: download, not a route -->
		<a class="button" href={url} download={`${filename}.wav`}>Download WAV</a>
		<button
			type="button"
			disabled={app.busy}
			onclick={() => app.generate(take)}
			title="Same music, new sound seed"
		>
			New take
		</button>
		<button type="button" class="ghost" onclick={() => app.reuse(take)}>Edit &amp; reuse</button>
		<button type="button" class="ghost" onclick={downloadJson}>Replay JSON</button>
		<button type="button" class="ghost danger" onclick={() => app.removeTake(take.id)}>
			Delete
		</button>
	</div>

	<details>
		<summary class="faint">Details</summary>
		<dl class="stats">
			<dt>Made in</dt>
			<dd>{formatDuration(stats.totalSec)} ({stats.realtime.toFixed(1)}× the song's length)</dd>
			{#if stats.scoreTokS}<dt>Score</dt>
				<dd>{take.timings.score?.units} tokens at {stats.scoreTokS.toFixed(1)} tok/s</dd>{/if}
			{#if stats.musicMsPerStep}<dt>Music tokens</dt>
				<dd>
					{take.timings.music?.units} tokens, {stats.musicMsPerStep.toFixed(1)} ms/step over {stats.musicStreams}
					stream{stats.musicStreams > 1 ? 's' : ''}
				</dd>{/if}
			{#if stats.prefillTokS}<dt>Prefill</dt>
				<dd>{stats.prefillTokS.toFixed(0)} tok/s</dd>{/if}
			{#if stats.soundSecPerEval}<dt>Sound</dt>
				<dd>
					{take.timings.sound?.units} evaluations, {formatMs(stats.soundSecPerEval * 1000)} each ({take
						.request.solver}, {take.request.steps} steps)
				</dd>{/if}
			{#if stats.decodeSecPerMin}<dt>Decoder</dt>
				<dd>{stats.decodeSecPerMin.toFixed(1)} s per minute of audio</dd>{/if}
			<dt>Guidance</dt>
			<dd>
				{take.request.cfgScale}{take.request.cfgLyrics !== null
					? ` / lyrics ${take.request.cfgLyrics}`
					: ''}
			</dd>
		</dl>
		{#if take.score}
			<pre class="mono score">{take.score}</pre>
		{/if}
		{#if take.request.lyrics}
			<pre class="mono lyrics">{take.request.lyrics}</pre>
		{/if}
	</details>
</article>

<style>
	.take {
		display: grid;
		gap: 10px;
		padding: 16px;
	}
	header {
		justify-content: space-between;
		align-items: flex-start;
		flex-wrap: nowrap;
	}
	.titles {
		min-width: 0;
	}
	.title {
		text-transform: none;
		letter-spacing: 0;
		font-size: 1rem;
		color: var(--text);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.style {
		margin: 2px 0 0;
		font-size: 0.8rem;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.len {
		color: var(--muted);
		font-size: 0.85rem;
	}
	audio {
		width: 100%;
		height: 40px;
	}
	.chips {
		gap: 6px;
	}
	.warn {
		color: var(--warn);
		border-color: rgba(242, 193, 78, 0.5);
	}
	.actions {
		gap: 6px;
	}
	.actions :is(button, .button) {
		padding: 6px 11px;
		font-size: 0.85rem;
	}
	.button {
		display: inline-block;
		text-decoration: none;
		border-radius: var(--radius-s);
		border: 1px solid transparent;
		background: linear-gradient(180deg, var(--accent-2), var(--accent));
		color: var(--accent-ink);
		font-weight: 600;
	}
	summary {
		font-size: 0.82rem;
	}
	.stats {
		display: grid;
		grid-template-columns: max-content 1fr;
		gap: 3px 14px;
		margin: 10px 0;
		font-size: 0.83rem;
	}
	dt {
		color: var(--muted);
	}
	dd {
		margin: 0;
	}
	pre {
		background: var(--bg-2);
		border: 1px solid var(--line);
		border-radius: var(--radius-s);
		padding: 10px;
		font-size: 0.75rem;
		max-height: 200px;
		overflow: auto;
		white-space: pre-wrap;
	}
</style>
