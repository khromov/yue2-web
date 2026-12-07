<script lang="ts">
	import { onMount } from 'svelte';
	import { asset } from '$app/paths';
	import { external, fixed, rich, t } from '../lib/i18n/i18n.svelte';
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
	import { PRESETS } from '../lib/yue2/request';
	import { FRAME_RATE } from '../lib/yue2/constants';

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

	const gpuOk = $derived((app.gpu?.ok ?? false) || app.selection.engine === 'mock');
	const usesScore = $derived(
		app.mode === 'pro' && app.request.cot !== 'off' && !!app.request.abc.trim()
	);
	const pro = $derived(app.mode === 'pro');
	const preset = PRESETS[0].values;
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

<div class="page">
	<header class="top">
		<div class="brand">
			<span class="mark" aria-hidden="true"><i></i><i></i><i></i><i></i></span>
			<span class="wordmark">YuE2</span>
			<span class="where mono">{t('top.where')}</span>
		</div>
		{#if app.gpu}
			<span
				class="gpu mono"
				class:bad={!app.gpu.ok}
				title={app.gpu.adapter ?? (app.gpu.reason ? external(app.gpu.reason) : undefined)}
			>
				<span class="led" class:on={app.gpu.ok} class:bad={!app.gpu.ok}></span>
				<span class="gpu-text">
					{app.gpu.ok ? `WebGPU · ${app.gpu.adapter || t('top.gpuReady')}` : t('top.noGpu')}
				</span>
			</span>
		{/if}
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
			<p class="eyebrow mono">
				<span class="led on" class:pulse={app.busy}></span>
				{t('hero.eyebrow')}
			</p>
			<h1 id="hero-title">
				<span class="l1">{t('hero.line1')}</span>
				<span class="l2">{t('hero.line2')}</span>
			</h1>
			<p class="lede">{t('hero.lede')}</p>
		</div>
		<div class="skyline" aria-hidden="true">
			<Bars count={88} tone="ghost" live={app.busy} seed={5} />
		</div>
	</section>

	{#if app.gpu && !app.gpu.ok}
		<div class="notice error" role="status">
			<span class="led bad" aria-hidden="true"></span>
			<span>
				<strong>{t('notice.noGpu')}</strong>
				{app.gpu.reason ? external(app.gpu.reason) : ''}
			</span>
		</div>
	{/if}

	{#if app.modelBase}
		<div class="notice" role="status">
			<span class="led" aria-hidden="true"></span>
			<span>
				<Rich parts={rich('notice.mirror')} slots={{ url }} />
				<button type="button" class="ghost small" onclick={() => app.setModelBase(null)}>
					{t('notice.useHf')}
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
			<ModelBar index={pro ? '04' : '02'} onStorage={() => (storageOpen = true)} />
			<div class="dock" class:sticky={pro}>
				<button
					type="button"
					class="primary go"
					disabled={!gpuOk || app.busy || !ready}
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
					{#if app.mode === 'simple'}
						{t('dock.simplePreset', {
							cfg: fixed(preset.cfgScale, 1),
							lyrics: fixed(preset.cfgLyrics ?? preset.cfgScale, 1),
							steps: t('take.steps', { count: preset.steps })
						})}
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
						<span class="count lcd" aria-hidden="true">
							{String(app.takes.length).padStart(2, '0')}
						</span>
					</div>
					{#each app.takes as take (take.id)}
						<TakeCard {take} />
					{/each}
				</section>
				<CompareTable />
			{:else if !app.run}
				<section class="panel empty">
					<div class="mod-head">
						<span class="idx">↳</span>
						<h2>{t('how.title')}</h2>
					</div>
					<ol>
						<li>
							<span class="num" aria-hidden="true">1</span>
							<div><strong>{t('how.scoreTitle')}</strong> {t('how.score')}</div>
						</li>
						<li>
							<span class="num" aria-hidden="true">2</span>
							<div>
								<strong>{t('how.tokensTitle')}</strong>
								{t('how.tokens', { rate: FRAME_RATE })}
							</div>
						</li>
						<li>
							<span class="num" aria-hidden="true">3</span>
							<div><strong>{t('how.soundTitle')}</strong> {t('how.sound')}</div>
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
	/* one row on wide screens; below that two: the brand and the mode switch, then the GPU status,
	   the language and GitHub. Both follow the DOM order, so Tab moves as the eye reads. */
	.top {
		display: grid;
		grid-template-columns: auto minmax(0, 1fr) auto auto;
		grid-template-areas: 'brand gpu modes aux';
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
	.where {
		font-size: 0.72rem;
		color: var(--faint);
		letter-spacing: 0.06em;
		padding-top: 3px;
	}
	.gpu {
		grid-area: gpu;
		justify-self: end;
		display: inline-flex;
		align-items: center;
		gap: 8px;
		min-width: 0;
		max-width: 280px;
		padding: 5px 12px;
		border-radius: 999px;
		border: 1px solid var(--line-2);
		background: var(--bg-2);
		font-size: 0.72rem;
		color: var(--muted);
	}
	.gpu-text {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.gpu.bad {
		color: var(--err);
		border-color: rgba(255, 111, 111, 0.35);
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
		background: linear-gradient(180deg, #e4ff6e, var(--signal) 50%, var(--signal-2));
		box-shadow:
			inset 0 1px 0 rgba(255, 255, 255, 0.5),
			0 4px 14px -4px rgba(214, 255, 60, 0.6);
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
	.eyebrow {
		display: inline-flex;
		align-items: center;
		gap: 10px;
		font-size: 0.72rem;
		letter-spacing: 0.16em;
		text-transform: uppercase;
		color: var(--muted);
	}
	h1 {
		margin: 18px 0 0;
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
		text-shadow: 0 0 60px rgba(214, 255, 60, 0.25);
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
		padding: 14px;
		border-radius: calc(var(--radius) + 4px);
		border: 1px solid var(--line);
		background: linear-gradient(180deg, #131316, #0d0d10);
		box-shadow: var(--shadow-lift);
	}
	.dock.sticky {
		position: sticky;
		bottom: 14px;
		z-index: 10;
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
		justify-content: space-between;
		padding: 8px 4px 0;
	}
	.section-title {
		font-size: 1.25rem;
		font-weight: 700;
		letter-spacing: -0.02em;
	}
	.count {
		font-size: 1.6rem;
		color: var(--faint);
	}

	/* ---------- empty state ---------- */
	.empty {
		display: grid;
		gap: 18px;
		background:
			radial-gradient(90% 70% at 100% 0%, rgba(120, 90, 255, 0.1), transparent 60%),
			linear-gradient(180deg, #15151a, var(--panel));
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
		grid-template-columns: 44px 1fr;
		gap: 14px;
		align-items: start;
		color: var(--muted);
		font-size: 0.9rem;
		line-height: 1.55;
	}
	.num {
		display: grid;
		place-items: center;
		width: 44px;
		height: 44px;
		border-radius: 12px;
		border: 1px solid var(--line-2);
		background: var(--bg-2);
		font-family: var(--display);
		font-weight: 800;
		font-size: 1.2rem;
		color: var(--signal);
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
				'gpu aux';
		}
		.gpu {
			justify-self: start;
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
		.gh-text,
		.where {
			display: none;
		}
		.gpu {
			max-width: 140px;
		}
	}
	@media (max-width: 420px) {
		.gpu {
			display: none;
		}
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
