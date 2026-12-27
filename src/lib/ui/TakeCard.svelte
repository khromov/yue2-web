<script lang="ts">
	import { onDestroy, untrack } from 'svelte';
	import { ENGINES } from '../engines';
	import {
		external,
		fixed,
		formatDate,
		formatNumber,
		rich,
		shownInEnglish,
		t
	} from '../i18n/i18n.svelte';
	import Rich from '../i18n/Rich.svelte';
	import { downloadMp3, mp3Job } from '../mp3/downloads.svelte';
	import { MODELS, DECODERS } from '../yue2/models';
	import { app } from './app.svelte';
	import { coverStyle } from './cover';
	import { formatDuration, formatMs, slug } from './format';
	import { plainModelName } from './labels';
	import { shareLink } from './share';
	import { statsOf } from './stats';
	import type { Take } from './takes-db';
	import WavePlayer from './WavePlayer.svelte';

	let { take }: { take: Take } = $props();

	// Simple mode shows the take, its plain model name and how long it took; the engine, the files,
	// the seeds, the speeds and the replay request are Pro mode's
	const pro = $derived(app.mode === 'pro');
	const title = $derived(app.titleOf(take.request));
	const stats = $derived(statsOf(take));
	const url = $derived(app.wavUrl(take));
	const filename = $derived(`${slug(title)}-${take.lmSeed}-${take.seed}`);
	const mp3 = $derived(mp3Job(take.id));
	const mp3Busy = $derived(mp3?.state === 'queued' || mp3?.state === 'encoding');
	const mp3Error = $derived(mp3?.state === 'failed' ? mp3.error : '');
	const percent = (fraction: number) =>
		formatNumber(fraction, { style: 'percent', maximumFractionDigits: 0 });
	/** For screen readers: the start, every quarter of the encoding, the end. */
	const mp3Status = $derived.by(() => {
		if (mp3?.state === 'queued') return t('take.mp3Queued');
		if (mp3?.state === 'encoding') {
			const quarter = Math.min(3, Math.floor(mp3.progress * 4)) / 4;
			return quarter ? t('take.mp3Progress', { percent: percent(quarter) }) : t('take.mp3Encoding');
		}
		if (mp3?.state === 'ready') return t(mp3.saved ? 'take.mp3Saved' : 'take.mp3Ready');
		return '';
	});
	const parent = $derived(take.parent ? app.takes.find((t) => t.id === take.parent) : undefined);

	// The share link, made ahead: the clipboard takes it only within the click (Safari doesn't wait
	// for a link still being deflated). Made once, from the take as it is (and its first take's
	// own, which a new take may need: share.ts), not kept in step with every token of it.
	let link = $state('');
	$effect(() => {
		const parentTake = parent;
		let current = true;
		untrack(() => shareLink(take, location.href, parentTake))
			.then((l) => current && (link = l))
			.catch((e: unknown) => console.warn('No share link:', e));
		return () => (current = false);
	});
	/** Copied a moment ago: the key says so. */
	let copied = $state(false);
	let copiedTimer: ReturnType<typeof setTimeout> | undefined;
	/** The link to copy by hand, when the clipboard refused it. */
	let manual = $state('');
	let manualField = $state<HTMLInputElement>();
	onDestroy(() => clearTimeout(copiedTimer));

	function share() {
		if (!link) return;
		const url = link;
		// no clipboard at all outside a secure context
		(navigator.clipboard?.writeText(url) ?? Promise.reject(new Error('No clipboard'))).then(
			() => {
				manual = '';
				copied = true;
				clearTimeout(copiedTimer);
				copiedTimer = setTimeout(() => (copied = false), 2500);
			},
			() => {
				copied = false;
				clearTimeout(copiedTimer);
				manual = url;
				// shown already: selected again
				manualField?.focus();
				manualField?.select();
			}
		);
	}

	function selectOnMount(el: HTMLInputElement) {
		el.focus();
		el.select();
	}

	const cover = $derived(coverStyle(take.request.style, take.lmSeed, take.seed));
	const made = $derived(
		formatDate(take.createdAt, {
			month: 'short',
			day: 'numeric',
			hour: '2-digit',
			minute: '2-digit'
		})
	);

	/** The take as a yue2.cpp / Ruach Studio request (yue-synth --request): it replays the take. */
	function downloadJson() {
		const r = take.request;
		const sampling = (s: typeof r.abcSampling) => ({
			temperature: s.temperature,
			top_p: s.topP,
			top_k: s.topK,
			repetition_penalty: s.repetitionPenalty,
			penalty_window: s.penaltyWindow,
			min_tokens: s.minTokens,
			max_tokens: s.maxTokens
		});
		const replay = {
			style: r.style,
			lyrics: r.lyrics,
			cot: r.cot,
			abc: take.score,
			duration: r.duration,
			cfg_scale: r.cfgScale,
			cfg_lyrics: r.cfgLyrics ?? -1,
			abc_sampling: sampling(r.abcSampling),
			semantic_sampling: sampling(r.semanticSampling),
			steps: r.steps,
			solver: r.solver,
			lm_seed: take.lmSeed,
			seed: take.seed,
			score_guard: r.scoreGuard,
			plan_retries: r.planRetries,
			semantic_tokens: take.tokens.join(','),
			// not read by yue2.cpp: where this take came from
			yue2_web: {
				...take.selection,
				...(take.selection.engine === 'webgpu-gguf' ? { fast: take.request.fast ?? false } : {}),
				made: new Date(take.createdAt).toISOString()
			}
		};
		const blob = new Blob([JSON.stringify(replay, null, 2)], { type: 'application/json' });
		const a = document.createElement('a');
		a.href = URL.createObjectURL(blob);
		a.download = `${filename}.json`;
		a.click();
		setTimeout(() => URL.revokeObjectURL(a.href), 1000);
	}
</script>

<!-- the encoder's own words, in English like the engines' -->
{#snippet detail()}<span lang={shownInEnglish({ text: mp3Error }) ? 'en' : undefined}>
		{external(mp3Error)}
	</span>{/snippet}

<article class="take" style={cover}>
	<div class="art" aria-hidden="true">
		<span class="grooves"></span>
		<span class="len lcd">{formatDuration(take.seconds)}</span>
	</div>

	<header class="head">
		<h3 class="title" {title}>{title}</h3>
		<p class="style">{take.request.style || t('take.noStyle')}</p>
	</header>

	<div class="player">
		<WavePlayer id={take.id} src={url} blob={take.wav} seconds={take.seconds} {title} />
	</div>

	<div class="meta">
		{#if pro}
			<span class="chip">{MODELS[take.selection.model]?.label ?? take.selection.model}</span>
			<span class="chip">
				{ENGINES[take.selection.engine]?.label ?? take.selection.engine} · {take.selection.weights}
			</span>
			<span class="chip">{DECODERS[take.selection.decoder]?.label ?? take.selection.decoder}</span>
			<span class="chip mono" title={t('take.seeds')}>{take.lmSeed} · {take.seed}</span>
		{:else}
			<span class="chip">
				{plainModelName(take.selection.model) ??
					MODELS[take.selection.model]?.label ??
					take.selection.model}
			</span>
		{/if}
		{#if take.remote}<span class="chip">{t('take.remote')}</span>{/if}
		{#if take.truncated}<span
				class="chip warn"
				title={t(pro ? 'take.truncatedNote' : 'take.truncatedNoteSimple')}
			>
				{t('take.truncated')}
			</span>{/if}
		{#if parent}<span class="chip parent">
				{t('take.newTakeOf', { title: app.titleOf(parent.request) })}
			</span>{/if}
	</div>

	<div class="actions">
		<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- a blob: download, not a route -->
		<a class="button small" href={url} download={`${filename}.wav`}>
			<svg class="btn-icon" viewBox="0 0 16 16" aria-hidden="true">
				<path
					d="M8 2v8.2m0 0L4.8 7M8 10.2 11.2 7M3 13.5h10"
					fill="none"
					stroke="currentColor"
					stroke-width="1.6"
					stroke-linecap="round"
					stroke-linejoin="round"
				/>
			</svg>
			{t('take.downloadWav')}
		</a>
		<!-- MP3: encoded on the click, in a worker (strings: take.*Mp3, take.mp3*) -->
		<button
			type="button"
			class={[
				'button small mp3',
				{
					busy: mp3Busy,
					encoding: mp3?.state === 'encoding',
					ready: mp3?.state === 'ready',
					unsaved: mp3?.state === 'ready' && !mp3.saved
				}
			]}
			aria-disabled={mp3Busy}
			aria-busy={mp3Busy}
			style:--progress={mp3?.state === 'encoding' ? mp3.progress : 0}
			onclick={() => downloadMp3(take, title, `${filename}.mp3`)}
		>
			{#if mp3?.state === 'encoding'}
				<span class="led on pulse" aria-hidden="true"></span>
				{t('take.mp3Encoding')} <span class="pct">{percent(mp3.progress)}</span>
			{:else if mp3?.state === 'queued'}
				<span class="led" aria-hidden="true"></span>
				{t('take.mp3Queued')}
			{:else}
				<svg class="btn-icon" viewBox="0 0 16 16" aria-hidden="true">
					<path
						d="M8 2v8.2m0 0L4.8 7M8 10.2 11.2 7M3 13.5h10"
						fill="none"
						stroke="currentColor"
						stroke-width="1.6"
						stroke-linecap="round"
						stroke-linejoin="round"
					/>
				</svg>
				{t(mp3?.state === 'ready' ? 'take.saveMp3' : 'take.downloadMp3')}
			{/if}
		</button>
		<span class="sr-only" role="status">{mp3Status}</span>
		<!-- not a status of the take, like the MP3's: said once, as the key says it -->
		<span class="sr-only" aria-live="polite">{copied ? t('take.linkCopied') : ''}</span>
		<button
			type="button"
			class="small share"
			aria-disabled={!link}
			title={t(pro ? 'take.shareNote' : 'take.shareNoteSimple')}
			onclick={share}
		>
			<svg class="btn-icon" viewBox="0 0 16 16" aria-hidden="true">
				{#if copied}
					<path
						d="M3.5 8.5 6.5 11.5 12.5 4.5"
						fill="none"
						stroke="currentColor"
						stroke-width="1.6"
						stroke-linecap="round"
						stroke-linejoin="round"
					/>
				{:else}
					<path
						d="M6.8 9.2a2.8 2.8 0 0 0 4 0l2.1-2.1a2.8 2.8 0 0 0-4-4l-.9.9M9.2 6.8a2.8 2.8 0 0 0-4 0L3.1 8.9a2.8 2.8 0 0 0 4 4l.9-.9"
						fill="none"
						stroke="currentColor"
						stroke-width="1.6"
						stroke-linecap="round"
						stroke-linejoin="round"
					/>
				{/if}
			</svg>
			{t(copied ? 'take.linkCopied' : 'take.share')}
		</button>
		<button
			type="button"
			class="small"
			disabled={app.busy}
			onclick={() => app.generate(take)}
			title={t(pro ? 'take.newTakeNote' : 'take.newTakeNoteSimple')}
		>
			<svg class="btn-icon" viewBox="0 0 16 16" aria-hidden="true">
				<path
					d="M13 8a5 5 0 1 1-1.6-3.7M13 2.5v2.8h-2.8"
					fill="none"
					stroke="currentColor"
					stroke-width="1.6"
					stroke-linecap="round"
					stroke-linejoin="round"
				/>
			</svg>
			{t('take.newTake')}
		</button>
		<button
			type="button"
			class="ghost small"
			disabled={app.busy}
			title={app.busy ? t('take.waitForRun') : undefined}
			onclick={() => app.reuse(take)}
		>
			{t('take.reuse')}
		</button>
		{#if pro}
			<button type="button" class="ghost small" onclick={downloadJson}>
				{t('take.replayJson')}
			</button>
		{/if}
		<button type="button" class="ghost small danger delete" onclick={() => app.removeTake(take.id)}>
			{t('take.delete')}
		</button>
		{#if manual}
			<label class="manual">
				<span>{t('take.shareManual')}</span>
				<input
					class="mono"
					readonly
					value={manual}
					bind:this={manualField}
					{@attach selectOnMount}
				/>
			</label>
		{/if}
		{#if mp3?.state === 'failed'}
			<p class="mp3-error" role="alert">
				{#if mp3Error}<Rich parts={rich('take.mp3FailedDetail')} slots={{ detail }} />{:else}
					{t('take.mp3Failed')}
				{/if}
			</p>
		{/if}
	</div>

	<details class="more">
		<summary class="disclose">{t('take.details')}</summary>
		<dl class="stats">
			<dt>{t('take.made')}</dt>
			<dd>{made}</dd>
			<dt>{t('take.madeIn')}</dt>
			<dd>
				{t('take.madeInValue', {
					time: formatDuration(stats.totalSec),
					factor: fixed(stats.realtime, 1)
				})}
			</dd>
			<!-- the speeds and settings of the run: Pro mode's -->
			{#if pro}
				{#if stats.scoreTokS}<dt>{t('take.score')}</dt>
					<dd>
						{t('take.scoreValue', {
							count: take.timings.score?.units ?? 0,
							rate: fixed(stats.scoreTokS, 1)
						})}
					</dd>{/if}
				{#if stats.musicMsPerStep}<dt>{t('take.music')}</dt>
					<dd>
						{t('take.musicValue', {
							tokens: t('take.tokens', { count: take.timings.music?.units ?? 0 }),
							ms: fixed(stats.musicMsPerStep, 1),
							streams: t('take.streams', { count: stats.musicStreams })
						})}
					</dd>{/if}
				{#if stats.prefillTokS}<dt>{t('take.prefill')}</dt>
					<dd>{t('take.rate', { rate: fixed(stats.prefillTokS, 0) })}</dd>{/if}
				{#if stats.soundSecPerEval}<dt>{t('take.sound')}</dt>
					<dd>
						{t('take.soundValue', {
							evaluations: t('take.evaluations', { count: take.timings.sound?.units ?? 0 }),
							each: formatMs(stats.soundSecPerEval * 1000),
							solver: take.request.solver,
							steps: t('take.steps', { count: take.request.steps })
						})}
					</dd>{/if}
				{#if stats.decodeSecPerMin}<dt>{t('take.decoder')}</dt>
					<dd>{t('take.decoderValue', { seconds: fixed(stats.decodeSecPerMin, 1) })}</dd>{/if}
				{#if take.selection.engine === 'webgpu-gguf'}<dt>{t('take.kernels')}</dt>
					<dd>{t(take.request.fast ? 'take.kernelsFast' : 'take.kernelsExact')}</dd>{/if}
				<dt>{t('take.guidance')}</dt>
				<dd>
					{take.request.cfgLyrics !== null
						? t('take.guidanceLyrics', {
								cfg: take.request.cfgScale,
								lyrics: take.request.cfgLyrics
							})
						: formatNumber(take.request.cfgScale)}
				</dd>
			{/if}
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
		position: relative;
		display: grid;
		grid-template-columns: 116px minmax(0, 1fr);
		grid-template-areas:
			'art head'
			'art player'
			'meta meta'
			'actions actions'
			'more more';
		column-gap: 18px;
		row-gap: 12px;
		padding: 18px;
		border-radius: var(--radius);
		border: 1px solid var(--line);
		background: linear-gradient(180deg, #15151a, var(--panel));
		box-shadow:
			inset 0 1px 0 rgba(255, 255, 255, 0.045),
			var(--shadow-lift);
		animation: arrive 0.6s var(--ease-out) both;
	}
	@keyframes arrive {
		from {
			opacity: 0;
			transform: translateY(14px) scale(0.985);
		}
	}

	/* generative cover: palette from the music, light from the sound seed */
	.art {
		grid-area: art;
		position: relative;
		align-self: start;
		aspect-ratio: 1;
		border-radius: 14px;
		overflow: hidden;
		background:
			radial-gradient(circle at var(--x) var(--y), var(--c1), transparent 58%),
			radial-gradient(
				circle at calc(100% - var(--y)) calc(100% - var(--x)),
				var(--c2),
				transparent 62%
			),
			conic-gradient(from var(--a), var(--c3), var(--c2), var(--c1), var(--c3));
		box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.14);
	}
	.art::before {
		/* film grain */
		content: '';
		position: absolute;
		inset: 0;
		opacity: 0.4;
		mix-blend-mode: overlay;
		background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='120' height='120'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='.9' numOctaves='2' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='120' height='120' filter='url(%23n)'/%3E%3C/svg%3E");
	}
	.grooves {
		/* a record's grooves, barely there */
		position: absolute;
		inset: 0;
		background: repeating-radial-gradient(
			circle at 50% 50%,
			rgba(0, 0, 0, 0.1) 0 1px,
			transparent 1px 5px
		);
		mask-image: radial-gradient(circle at 50% 50%, #000 0 64%, transparent 65%);
	}
	.len {
		position: absolute;
		left: 7px;
		bottom: 7px;
		padding: 3px 7px 2px;
		border-radius: 7px;
		background: rgba(9, 9, 11, 0.72);
		backdrop-filter: blur(6px);
		color: var(--text);
		font-size: 0.9rem;
		line-height: 1.1;
	}

	.head {
		grid-area: head;
		min-width: 0;
		align-self: end;
	}
	.title {
		letter-spacing: -0.01em;
		font-size: 1.12rem;
		font-weight: 650;
		color: var(--text);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.style {
		margin: 3px 0 0;
		font-size: 0.8rem;
		color: var(--faint);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.player {
		grid-area: player;
		min-width: 0;
		align-self: end;
	}

	.meta {
		grid-area: meta;
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
		padding-top: 12px;
		border-top: 1px solid var(--line);
	}
	.meta .chip {
		font-size: 0.72rem;
		padding: 2px 9px;
	}
	.warn {
		color: var(--warn);
		border-color: rgba(255, 203, 92, 0.45);
	}
	.parent {
		color: var(--text);
		border-color: color-mix(in srgb, var(--c1) 55%, transparent);
	}

	.actions {
		grid-area: actions;
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
		align-items: center;
	}
	.delete {
		margin-left: auto;
	}
	.mp3 {
		position: relative;
		overflow: hidden;
	}
	.mp3.busy {
		cursor: progress;
		border-color: var(--signal-line);
	}
	/* made: the icon lights up; made but not saved yet (the click that asked for it had expired):
	   the whole key lights up until it is pressed */
	.mp3.ready .btn-icon {
		color: var(--signal);
	}
	.mp3.unsaved,
	.mp3.unsaved:hover {
		color: var(--signal);
		border-color: var(--signal-line);
		background: var(--signal-soft);
	}
	.mp3.unsaved:hover {
		border-color: var(--signal);
	}
	/* a thin meter along the key's lower edge, lit as far as the encoding has got */
	.mp3.encoding::after {
		content: '';
		position: absolute;
		left: 0;
		bottom: 0;
		height: 2px;
		width: calc(var(--progress) * 100%);
		background: var(--signal);
		transition: width 0.2s linear;
	}
	.mp3 .led {
		width: 7px;
		height: 7px;
	}
	.pct {
		min-width: 5ch; /* 100 %, as Swedish writes it */
		font-family: var(--mono);
		font-variant-numeric: tabular-nums;
		text-align: right;
	}
	.manual {
		flex-basis: 100%;
		display: grid;
		gap: 4px;
		margin: 2px 0 0;
		font-size: 0.78rem;
		color: var(--muted);
	}
	.manual input {
		width: 100%;
		font-size: 0.74rem;
	}
	.mp3-error {
		flex-basis: 100%;
		margin: 2px 0 0;
		font-size: 0.78rem;
		color: var(--err);
	}

	.more {
		grid-area: more;
	}
	summary {
		font-size: 0.8rem;
		color: var(--faint);
		width: max-content;
	}
	summary:hover {
		color: var(--text);
	}
	.stats {
		display: grid;
		grid-template-columns: max-content 1fr;
		gap: 5px 16px;
		margin: 12px 0;
		font-size: 0.82rem;
	}
	dt {
		color: var(--faint);
	}
	dd {
		margin: 0;
		color: var(--muted);
	}
	pre {
		margin: 8px 0 0;
		background: var(--bg-2);
		border: 1px solid var(--line);
		border-radius: var(--radius-s);
		padding: 12px;
		font-size: 0.74rem;
		line-height: 1.55;
		color: var(--muted);
		max-height: 200px;
		overflow: auto;
		white-space: pre-wrap;
	}

	@media (max-width: 520px) {
		.take {
			grid-template-columns: 64px minmax(0, 1fr);
			grid-template-areas:
				'art head'
				'player player'
				'meta meta'
				'actions actions'
				'more more';
			column-gap: 14px;
			padding: 14px;
		}
		.art {
			border-radius: 11px;
		}
		.len {
			display: none;
		}
		.head {
			align-self: center;
		}
		.title {
			font-size: 1rem;
		}
		.delete {
			margin-left: 0;
		}
	}
</style>
