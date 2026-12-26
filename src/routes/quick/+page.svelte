<script lang="ts">
	// Quick song: lyrics and a style in, a whole song out. The page that was at '/' before the editor
	// was (docs/STUDIO.md); its share links (#song=…) still point there and are forwarded.
	import { onMount } from 'svelte';
	import { resolve } from '$app/paths';
	import { external, rich, t } from '../../lib/i18n/i18n.svelte';
	import Rich from '../../lib/i18n/Rich.svelte';
	import { app } from '../../lib/ui/app.svelte';
	import Bars from '../../lib/ui/Bars.svelte';
	import CompareTable from '../../lib/ui/CompareTable.svelte';
	import Compose from '../../lib/ui/Compose.svelte';
	import LanguageSwitch from '../../lib/ui/LanguageSwitch.svelte';
	import ModelBar from '../../lib/ui/ModelBar.svelte';
	import ProSettings from '../../lib/ui/ProSettings.svelte';
	import RunPanel from '../../lib/ui/RunPanel.svelte';
	import ScoreEditor from '../../lib/ui/ScoreEditor.svelte';
	import StorageDialog from '../../lib/ui/StorageDialog.svelte';
	import TakeCard from '../../lib/ui/TakeCard.svelte';
	import { keepAwake } from '../../lib/ui/wake-lock';
	import { ENGINES } from '../../lib/engines';
	import { remoteSelection } from '../../lib/remote/client';
	import { FRAME_RATE } from '../../lib/yue2/constants';
	import { DECODERS, MODELS } from '../../lib/yue2/models';
	import type { Selection } from '../../lib/yue2/pipeline';
	import GitHubLink from '../GitHubLink.svelte';
	import SiteFooter from '../SiteFooter.svelte';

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

	// The queue of the remote server while it is the choice (a run reports its own place)
	$effect(() => {
		if (!ready || !app.runsRemote) return;
		void app.refreshRemote();
		const id = setInterval(() => {
			if (!document.hidden && !app.busy) void app.refreshRemote();
		}, 15_000);
		return () => clearInterval(id);
	});

	/** A song can be made: on this GPU, with the stand-in engine, or on the remote server. */
	const canRun = $derived(
		(app.gpu?.ok ?? false) || app.selection.engine === 'mock' || app.runsRemote
	);
	const usesScore = $derived(
		app.mode === 'pro' && app.request.cot !== 'off' && !!app.request.abc.trim()
	);
	const pro = $derived(app.mode === 'pro');

	/** What the remote server would run the form's selection with, once it has said. */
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

<div class="page">
	<header class="top">
		<div class="brand">
			<span class="mark" aria-hidden="true"><i></i><i></i><i></i><i></i></span>
			<span class="wordmark">YuE2</span>
		</div>
		<div class="modes" role="radiogroup" aria-label={t('top.mode')}>
			<span class={['thumb', { right: pro }]} aria-hidden="true"></span>
			<button
				type="button"
				role="radio"
				aria-checked={app.mode === 'simple'}
				class={{ on: app.mode === 'simple' }}
				onclick={() => (app.mode = 'simple')}
			>
				{t('top.simple')}
			</button>
			<button
				type="button"
				role="radio"
				aria-checked={app.mode === 'pro'}
				class={{ on: app.mode === 'pro' }}
				onclick={() => (app.mode = 'pro')}
			>
				{t('top.pro')}
			</button>
		</div>
		<!-- the way back: this page is one of two (src/routes/+page.svelte is the editor) -->
		<a class="studio" href={resolve('/')}>
			<svg viewBox="0 0 20 20" aria-hidden="true">
				<path
					fill="none"
					stroke="currentColor"
					stroke-width="1.5"
					stroke-linecap="round"
					stroke-linejoin="round"
					d="M9 4.5 3.5 10 9 15.5M3.5 10H17"
				/>
			</svg>
			{t('top.studio')}
		</a>
		<div class="aux">
			<LanguageSwitch />
			<GitHubLink />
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

	<!-- not while songs go to the remote server: this browser's GPU doesn't matter then -->
	{#if app.gpu && !app.gpu.ok && !app.runsRemote}
		<div class="notice error" role="status">
			<span class="led bad" aria-hidden="true"></span>
			<span>
				<strong>{t('notice.noGpu')}</strong>
				{app.gpu.reason ? external(app.gpu.reason) : ''}
				{#if app.remoteOffered}{t('notice.noGpuRemote')}{/if}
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
					{#if shared.remote && app.remoteOffered && !app.runsRemote}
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
			<div class={['dock', { sticky: pro }]} data-downloads-first={app.downloadsFirst}>
				<!-- on the remote server nothing downloads here -->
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

	<SiteFooter local={!app.runsRemote} blood={app.remoteInfo?.engine === 'blood'} />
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
	/* one row on wide screens; below that two: the brand and the mode switch, then the way back to
	   the studio, the language and GitHub. Both follow the DOM order, so Tab moves as the eye reads. A working GPU needs no badge:
	   a missing one gets the notice under the hero, and Pro mode names the adapter (ModelBar). */
	.top {
		display: grid;
		grid-template-columns: auto minmax(0, 1fr) auto auto auto;
		grid-template-areas: 'brand . modes studio aux';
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
	.studio {
		grid-area: studio;
		display: inline-flex;
		align-items: center;
		gap: 7px;
		padding: 7px 10px;
		border-radius: 10px;
		color: var(--muted);
		font-size: 0.85rem;
		text-decoration: none;
		white-space: nowrap;
	}
	.studio:hover {
		color: var(--text);
		background: var(--panel-2);
	}
	.studio svg {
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
				'studio aux';
		}
		.modes,
		.aux {
			justify-self: end;
		}
		/* in line with the brand's mark above it */
		.studio {
			justify-self: start;
			margin-left: -10px;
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
