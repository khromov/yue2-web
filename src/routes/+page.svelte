<script lang="ts">
	import { onMount } from 'svelte';
	import { asset } from '$app/paths';
	import { external, rich, t } from '../lib/i18n/i18n.svelte';
	import Rich from '../lib/i18n/Rich.svelte';
	import { app } from '../lib/ui/app.svelte';
	import Bars from '../lib/ui/Bars.svelte';
	import CompareTable from '../lib/ui/CompareTable.svelte';
	import Compose from '../lib/ui/Compose.svelte';
	import LanguageSwitch from '../lib/ui/LanguageSwitch.svelte';
	import ModelBar from '../lib/ui/ModelBar.svelte';
	import ProSettings from '../lib/ui/ProSettings.svelte';
	import RunPanel from '../lib/ui/RunPanel.svelte';
	import ScoreEditor from '../lib/ui/ScoreEditor.svelte';
	import StorageDialog from '../lib/ui/StorageDialog.svelte';
	import TakeCard from '../lib/ui/TakeCard.svelte';
	import { keepAwake } from '../lib/ui/wake-lock';
	import { ENGINES } from '../lib/engines';
	import { remoteSelection } from '../lib/remote/client';
	import { FRAME_RATE } from '../lib/yue2/constants';
	import { DECODERS, MODELS } from '../lib/yue2/models';
	import type { Selection } from '../lib/yue2/pipeline';

	let storageOpen = $state(false);
	let ready = $state(false);

	onMount(() => {
		void app.init().then(() => (ready = true));
	});

	// Remember the form between visits
	$effect(() => {
		if (!ready) return;
		void JSON.stringify([app.mode, app.selection, app.request, app.keepSeeds]);
		const id = setTimeout(() => app.persist(), 300);
		return () => clearTimeout(id);
	});

	// Keep the screen on while a run (a song or a score, with its downloads) is under way
	$effect(() => {
		if (app.busy) return keepAwake();
	});

	// Whether the next run downloads the models first: for this selection, and again after each run
	// and each visit to the Storage dialog (which deletes files)
	$effect(() => {
		if (!ready || app.busy || storageOpen) return;
		void [app.selection.engine, app.selection.model, app.selection.weights, app.selection.decoder];
		void app.modelBase;
		void app.checkDownloads();
	});

	// The cloud's queue while it is the choice (a run reports its own place)
	$effect(() => {
		if (!ready || !app.runsRemote) return;
		void app.refreshRemote();
		const id = setInterval(() => {
			if (!document.hidden && !app.busy) void app.refreshRemote();
		}, 15_000);
		return () => clearInterval(id);
	});

	/** A song can be made: on this GPU, with the stand-in engine, or in the cloud. */
	const canRun = $derived(
		(app.gpu?.ok ?? false) || app.selection.engine === 'mock' || app.runsRemote
	);
	const usesScore = $derived(
		app.mode === 'pro' && app.request.cot !== 'off' && !!app.request.abc.trim()
	);
	const pro = $derived(app.mode === 'pro');
	/** The commit this build was made from, inlined by vite.config.ts: '' without git */
	const build = __BUILD_COMMIT__;

	/** What the cloud would run the form's selection with, once it has said. */
	const serverRuns = $derived(
		app.runsRemote && app.remoteInfo ? remoteSelection(app.selection, app.remoteInfo) : null
	);
	const sameSelection = (a: Selection, b: Selection) =>
		a.engine === b.engine &&
		a.model === b.model &&
		a.weights === b.weights &&
		a.decoder === b.decoder;

	/** The notice goes, and the focus to the go button (its key no longer exists). */
	function dismissShared() {
		app.dismissShared();
		go?.focus();
	}
	let go = $state<HTMLButtonElement>();

	/** A shared song's model, engine and files, by name where this version knows them. */
	const madeWith = (s: Selection) =>
		[
			MODELS[s.model]?.label ?? s.model,
			ENGINES[s.engine]?.label ?? s.engine,
			s.weights,
			DECODERS[s.decoder]?.label ?? s.decoder
		].join(' · ');
</script>

{#snippet url()}<span class="mono">{app.modelBase}</span>{/snippet}
{#snippet ftw()}<a href="https://huggingface.co/goldhub/YuE2-RS-FTW-4.6B">
		YuE2-RS-FTW-4.6B
	</a>{/snippet}
{#snippet map()}<a href="https://huggingface.co/m-a-p/YuE2-3B">YuE2-3B</a>{/snippet}
{#snippet cpp()}<a href="https://github.com/ServeurpersoCom/yue2.cpp">yue2.cpp</a>{/snippet}
<!-- the MP3 export's encoder: its notice, its license and its exact source ship with the site -->
{#snippet lame(text: string)}<a href={asset('licenses/NOTICE.txt')}>{text}</a>{/snippet}
{#snippet lgpl(text: string)}<a href={asset('licenses/lame/COPYING.txt')}>{text}</a>{/snippet}
{#snippet source(text: string)}<a href={asset('licenses/lame/lame-3.100-arseneyr-98db548.tar.gz')}>
		{text}
	</a>{/snippet}
<!-- the commit the site was built from: its short hash, as GitHub shows it -->
{#snippet commit()}<a class="mono" href="https://github.com/khromov/yue2-web/commit/{build}">
		{build.slice(0, 7)}
	</a>{/snippet}

<div class="page">
	<header class="top">
		<div class="brand">
			<span class="mark" aria-hidden="true"><i></i><i></i><i></i><i></i></span>
			<span class="wordmark">YuE2</span>
		</div>
		<div class="modes" role="radiogroup" aria-label={t('top.mode')}>
			<span class="thumb" class:right={pro} aria-hidden="true"></span>
			<button
				type="button"
				role="radio"
				aria-checked={app.mode === 'simple'}
				class:on={app.mode === 'simple'}
				onclick={() => (app.mode = 'simple')}
			>
				{t('top.simple')}
			</button>
			<button
				type="button"
				role="radio"
				aria-checked={app.mode === 'pro'}
				class:on={app.mode === 'pro'}
				onclick={() => (app.mode = 'pro')}
			>
				{t('top.pro')}
			</button>
		</div>
		<div class="aux">
			<LanguageSwitch />
			<a class="gh" href="https://github.com/khromov/yue2-web" target="_blank" rel="noreferrer">
				<svg viewBox="0 0 16 16" aria-hidden="true">
					<path
						fill="currentColor"
						d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27s1.36.09 2 .27c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8Z"
					/>
				</svg>
				<span class="gh-text">GitHub</span>
			</a>
		</div>
	</header>

	<section class="hero" aria-labelledby="hero-title">
		<div class="hero-copy">
			<h1 id="hero-title">
				<span class="l1">{t('hero.line1')}</span>
				<span class="l2">{t('hero.line2')}</span>
			</h1>
			<p class="lede">{t('hero.lede')}</p>
		</div>
		<div class="skyline" aria-hidden="true">
			<Bars count={88} tone="ghost" seed={5} />
		</div>
	</section>

	<!-- not while songs go to the cloud: this browser's GPU doesn't matter then -->
	{#if app.gpu && !app.gpu.ok && !app.runsRemote}
		<div class="notice error" role="status">
			<span class="led bad" aria-hidden="true"></span>
			<span>
				<strong>{t('notice.noGpu')}</strong>
				{app.gpu.reason ? external(app.gpu.reason) : ''}
				{#if app.remoteOffered && app.remoteOnline !== false}{t('notice.noGpuRemote')}{/if}
			</span>
		</div>
	{/if}

	{#if app.modelBase}
		<div class="notice" role="status">
			<span>
				<Rich parts={rich('notice.mirror')} slots={{ url }} />
				<button type="button" class="ghost small" onclick={() => app.setModelBase(null)}>
					{t('notice.useHf')}
				</button>
			</span>
		</div>
	{/if}

	<!-- a share link opened (src/lib/ui/share.ts): its song is in the form, or it couldn't be read -->
	{#if app.shared?.status === 'broken'}
		<div class="notice error" role="status">
			<span class="led bad" aria-hidden="true"></span>
			<span>
				{t('notice.sharedBroken')}
				<button type="button" class="ghost small" onclick={dismissShared}>
					{t('notice.dismiss')}
				</button>
			</span>
		</div>
	{:else if app.shared?.status === 'loaded'}
		{@const shared = app.shared}
		<div class="notice" role="status">
			<span>
				<!-- Simple mode draws new seeds, and names no engine or kernels -->
				{#if !pro}
					<Rich parts={rich('notice.sharedSimple')} />
				{:else}
					<Rich parts={rich('notice.shared')} />
					{#if shared.music}{t('notice.sharedMusic')}{/if}
					{#if shared.fast !== null}
						{t(shared.fast ? 'notice.sharedFastOn' : 'notice.sharedFastOff')}
					{/if}
					{#if shared.other}
						{t('notice.sharedOther', { made: madeWith(shared.made) })}
					{:else if serverRuns && !sameSelection(serverRuns, shared.made)}
						{t('notice.sharedServer', { made: madeWith(serverRuns) })}
					{/if}
					{#if shared.remote && app.remoteOffered && app.remoteOnline !== false && !app.runsRemote}
						{t('notice.sharedRemote')}
					{/if}
				{/if}
				<button type="button" class="ghost small" onclick={() => app.restoreForm()}>
					{t('notice.sharedUndo')}
				</button>
				<button type="button" class="ghost small" onclick={dismissShared}>
					{t('notice.dismiss')}
				</button>
			</span>
		</div>
	{/if}

	<main class="grid">
		<div class="col left">
			<Compose />
			{#if pro}
				<ScoreEditor />
				<ProSettings />
			{/if}
			<ModelBar onStorage={() => (storageOpen = true)} />
			<!-- data-downloads-first: the check's answer, once known (e2e/first-run.e2e.ts waits for it) -->
			<div class="dock" class:sticky={pro} data-downloads-first={app.downloadsFirst}>
				<!-- in the cloud nothing downloads here -->
				{#if canRun && !app.runsRemote && !app.busy && app.downloadsFirst}
					<p class="first-run">
						<span class="led" aria-hidden="true"></span>{t('dock.firstRun')}
					</p>
				{/if}
				<button
					type="button"
					bind:this={go}
					class="primary go"
					disabled={!canRun || app.busy || !ready}
					onclick={() => app.generate()}
				>
					<span class="go-icon" aria-hidden="true">
						{#if app.busy}
							<span class="spinner"></span>
						{:else}
							<svg viewBox="0 0 24 24">
								<path
									d="M8 5.6v12.8a1 1 0 0 0 1.52.85l10.2-6.4a1 1 0 0 0 0-1.7L9.52 4.75A1 1 0 0 0 8 5.6Z"
								/>
							</svg>
						{/if}
					</span>
					<span class="go-label">
						{#if app.busy}{t('dock.working')}{:else if usesScore}{t('dock.makeFromScore')}{:else}{t(
								'dock.make'
							)}{/if}
					</span>
				</button>
				<p class="caption">
					<!-- simple mode runs Ruach Studio's preset with new seeds: Pro mode shows its values -->
					{#if app.mode === 'simple'}
						{t('dock.newTakes')}
					{:else}
						{t(app.keepSeeds ? 'dock.seedsKept' : 'dock.seedsNew')}
					{/if}
					{t('dock.time')}
				</p>
			</div>
		</div>

		<div class="col right-col">
			<RunPanel />
			{#if app.takes.length}
				<section class="takes" aria-label={t('takes.title')}>
					<div class="takes-head">
						<h2 class="section-title">{t('takes.title')}</h2>
						<span class="count" aria-hidden="true">{app.takes.length}</span>
					</div>
					{#each app.takes as take (take.id)}
						<TakeCard {take} />
					{/each}
				</section>
				<!-- a benchmark of engines and files: Pro mode's -->
				{#if pro}<CompareTable />{/if}
			{:else if !app.run}
				<section class="panel empty">
					<div class="mod-head">
						<h2>{t('how.title')}</h2>
					</div>
					<!-- Pro mode in the words of its run panel and settings, simple mode in plain ones -->
					<ol>
						<li>
							<span class="num" aria-hidden="true">1</span>
							<div>
								<strong>{t('how.scoreTitle')}</strong>
								{t(pro ? 'how.score' : 'how.scoreSimple')}
							</div>
						</li>
						<li>
							<span class="num" aria-hidden="true">2</span>
							<div>
								{#if pro}
									<strong>{t('how.tokensTitle')}</strong>
									{t('how.tokens', { rate: FRAME_RATE })}
								{:else}
									<strong>{t('how.musicTitle')}</strong>
									{t('how.musicSimple')}
								{/if}
							</div>
						</li>
						<li>
							<span class="num" aria-hidden="true">3</span>
							<div>
								<strong>{t('how.soundTitle')}</strong>
								{t(pro ? 'how.sound' : 'how.soundSimple')}
							</div>
						</li>
					</ol>
					<p class="faint note">{t('how.note')}</p>
				</section>
			{/if}
		</div>
	</main>

	<footer>
		<p>
			<Rich parts={rich('footer')} slots={{ ftw, map, cpp }} />
			<Rich parts={rich('footer.mp3')} slots={{ lame, lgpl, source }} />
			{#if build}<span class="version">
					<Rich parts={rich('footer.version')} slots={{ commit }} />
				</span>{/if}
		</p>
	</footer>
</div>

<StorageDialog bind:open={storageOpen} />

<style>
	.page {
		max-width: 1380px;
		margin: 0 auto;
		padding: 18px 28px 48px;
		display: grid;
		gap: 22px;
	}

	/* ---------- top bar ---------- */
	/* one row on wide screens; below that two: the brand and the mode switch, then the language and
	   GitHub. Both follow the DOM order, so Tab moves as the eye reads. A working GPU needs no badge:
	   a missing one gets the notice under the hero, and Pro mode names the adapter (ModelBar). */
	.top {
		display: grid;
		grid-template-columns: auto minmax(0, 1fr) auto auto;
		grid-template-areas: 'brand . modes aux';
		align-items: center;
		gap: 14px 12px;
	}
	.brand {
		grid-area: brand;
		display: flex;
		align-items: center;
		gap: 11px;
		min-width: 0;
	}
	.aux {
		grid-area: aux;
		display: flex;
		align-items: center;
		gap: 12px;
	}
	.mark {
		display: inline-flex;
		align-items: center;
		gap: 3px;
		width: 38px;
		height: 38px;
		padding: 0 8px;
		border-radius: 11px;
		background: #000;
		border: 1px solid var(--line-2);
	}
	.mark i {
		flex: 1;
		border-radius: 3px;
		background: var(--signal);
	}
	.mark i:nth-child(1) {
		height: 40%;
	}
	.mark i:nth-child(2) {
		height: 72%;
	}
	.mark i:nth-child(3) {
		height: 54%;
	}
	.mark i:nth-child(4) {
		height: 88%;
	}
	.wordmark {
		font-family: var(--display);
		font-weight: 800;
		font-size: 1.32rem;
		letter-spacing: -0.03em;
	}

	/* the mode switch: a two-way hardware toggle */
	.modes {
		grid-area: modes;
		position: relative;
		display: grid;
		grid-template-columns: 1fr 1fr;
		padding: 4px;
		border-radius: 999px;
		background: var(--bg-2);
		border: 1px solid var(--line-2);
		box-shadow: inset 0 2px 6px rgba(0, 0, 0, 0.5);
	}
	.thumb {
		position: absolute;
		top: 4px;
		bottom: 4px;
		left: 4px;
		width: calc(50% - 4px);
		border-radius: 999px;
		background: var(--signal);
		box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.5);
		transition: transform 0.35s var(--ease-out);
	}
	.thumb.right {
		transform: translateX(100%);
	}
	.modes button {
		position: relative;
		z-index: 1;
		border: none;
		border-radius: 999px;
		background: transparent;
		box-shadow: none;
		color: var(--muted);
		padding: 6px 18px;
		font-size: 0.85rem;
		min-width: 74px;
		transition: color 0.25s;
	}
	.modes button:hover:not(:disabled) {
		background: transparent;
		color: var(--text);
	}
	.modes button.on,
	.modes button.on:hover:not(:disabled) {
		color: var(--signal-ink);
	}
	.gh {
		display: inline-flex;
		align-items: center;
		gap: 7px;
		padding: 7px 10px;
		border-radius: 10px;
		color: var(--muted);
		font-size: 0.85rem;
		text-decoration: none;
	}
	.gh:hover {
		color: var(--text);
		background: var(--panel-2);
	}
	.gh svg {
		width: 17px;
		height: 17px;
	}

	/* ---------- hero ---------- */
	.hero {
		position: relative;
		padding: 26px 0 22px;
		overflow: hidden;
		isolation: isolate;
	}
	.hero-copy {
		position: relative;
		z-index: 1;
		max-width: 920px;
	}
	h1 {
		margin: 0;
		font-family: var(--display);
		font-weight: 800;
		font-size: clamp(2.3rem, 5.6vw, 4.6rem);
		line-height: 0.98;
		letter-spacing: -0.035em;
		word-spacing: 0.08em;
	}
	h1 span {
		display: block;
		animation: rise 0.9s var(--ease-out) both;
	}
	.l2 {
		color: var(--signal);
		animation-delay: 0.08s;
	}
	@keyframes rise {
		from {
			opacity: 0;
			transform: translateY(0.35em);
		}
	}
	.lede {
		margin-top: 20px;
		max-width: 560px;
		font-size: 1.02rem;
		line-height: 1.6;
		color: var(--muted);
	}
	.skyline {
		position: absolute;
		z-index: 0;
		right: -10px;
		bottom: 0;
		width: min(720px, 62%);
		height: 78%;
		opacity: 0.85;
		mask-image: linear-gradient(90deg, transparent, #000 35%), linear-gradient(0deg, #000, #000);
		mask-composite: intersect;
		-webkit-mask-image: linear-gradient(90deg, transparent, #000 40%);
	}

	/* ---------- layout ---------- */
	.grid {
		display: grid;
		grid-template-columns: minmax(0, 1.08fr) minmax(0, 1fr);
		gap: 22px;
		align-items: start;
	}
	.col {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: 18px;
		align-content: start;
	}
	.right-col {
		align-self: stretch;
	}

	/* ---------- the go button ---------- */
	.dock {
		display: grid;
		gap: 10px;
	}
	/* in pro mode the dock sticks to the bottom over the long form: then it needs its own backdrop */
	.dock.sticky {
		position: sticky;
		bottom: 14px;
		z-index: 10;
		padding: 14px;
		border-radius: calc(var(--radius) + 4px);
		border: 1px solid var(--line);
		background: rgba(14, 14, 17, 0.88);
		backdrop-filter: blur(14px);
		box-shadow:
			0 -10px 40px -10px rgba(0, 0, 0, 0.8),
			0 0 0 1px rgba(255, 255, 255, 0.03);
	}
	.go {
		display: flex;
		align-items: center;
		justify-content: center;
		gap: 14px;
		width: 100%;
		min-height: 64px;
		padding: 12px 20px;
		border-radius: 16px;
		font-family: var(--display);
		font-size: 1.12rem;
		font-weight: 700;
		letter-spacing: -0.01em;
	}
	.go-icon {
		display: grid;
		place-items: center;
		width: 34px;
		height: 34px;
		border-radius: 50%;
		background: var(--signal-ink);
		color: var(--signal);
		flex: none;
	}
	.go:disabled .go-icon {
		background: var(--line-2);
		color: var(--faint);
	}
	.go-icon svg {
		width: 17px;
		height: 17px;
		fill: currentColor;
		margin-left: 2px;
	}
	.spinner {
		width: 16px;
		height: 16px;
		border-radius: 50%;
		border: 2px solid currentColor;
		border-right-color: transparent;
		animation: spin 0.8s linear infinite;
	}
	@keyframes spin {
		to {
			transform: rotate(360deg);
		}
	}
	.go-label {
		text-align: left;
	}
	/* a first run downloads the models: said once, above the button */
	.first-run {
		font-size: 0.8rem;
		color: var(--muted);
		text-align: center;
		text-wrap: balance;
	}
	/* in the line, so that it stays by the text when it wraps */
	.first-run .led {
		margin-right: 8px;
		vertical-align: 1px;
		background: var(--warn);
		box-shadow: 0 0 10px rgba(255, 203, 92, 0.5);
	}
	.caption {
		font-size: 0.76rem;
		color: var(--faint);
		text-align: center;
		padding: 0 8px 2px;
	}

	/* ---------- takes ---------- */
	.takes {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: 16px;
	}
	.takes-head {
		display: flex;
		align-items: baseline;
		gap: 10px;
		padding: 8px 4px 0;
	}
	.section-title {
		font-size: 1.25rem;
		font-weight: 700;
		letter-spacing: -0.02em;
	}
	.count {
		font-size: 0.95rem;
		color: var(--faint);
	}

	/* ---------- empty state ---------- */
	.empty {
		display: grid;
		gap: 18px;
	}
	@media (min-width: 1024px) {
		.empty {
			position: sticky;
			top: 16px;
		}
	}
	.empty ol {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		gap: 14px;
	}
	.empty li {
		display: grid;
		grid-template-columns: 20px 1fr;
		gap: 12px;
		align-items: start;
		color: var(--muted);
		font-size: 0.9rem;
		line-height: 1.55;
	}
	.num {
		font-family: var(--display);
		font-weight: 800;
		color: var(--faint);
	}
	.empty strong {
		color: var(--text);
	}
	.note {
		font-size: 0.8rem;
		padding-top: 14px;
		border-top: 1px solid var(--line);
	}

	footer {
		font-size: 0.76rem;
		color: var(--faint);
		border-top: 1px solid var(--line);
		padding-top: 18px;
		margin-top: 10px;
		max-width: 920px;
	}
	footer a {
		color: var(--muted);
	}
	/* "Version 1a2b3c4." stays on one line */
	footer .version {
		white-space: nowrap;
	}

	@media (max-width: 1023px) {
		.grid {
			grid-template-columns: minmax(0, 1fr);
		}
		.right-col {
			align-self: start;
		}
		.top {
			grid-template-columns: minmax(0, 1fr) auto;
			grid-template-areas:
				'brand modes'
				'. aux';
		}
		.modes,
		.aux {
			justify-self: end;
		}
	}
	@media (max-width: 720px) {
		.page {
			padding: 14px 14px 32px;
			gap: 16px;
		}
		.hero {
			padding: 20px 0 22px;
		}
		.skyline {
			width: 100%;
			height: 46%;
			opacity: 0.55;
		}
		.lede {
			font-size: 0.94rem;
		}
		.gh-text {
			display: none;
		}
	}
	@media (max-width: 420px) {
		.modes button {
			min-width: 0;
			padding: 6px 14px;
		}
		.go {
			font-size: 0.95rem;
			min-height: 56px;
			gap: 12px;
			padding: 10px 14px;
		}
		.go-icon {
			width: 30px;
			height: 30px;
		}
		.dock.sticky {
			padding: 8px;
			bottom: 8px;
		}
		.dock.sticky .caption {
			display: none;
		}
	}
</style>
