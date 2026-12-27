<script lang="ts">
	// The editor (docs/STUDIO.md). What is prerendered is a page about it, for crawlers and for people
	// without JavaScript; with JavaScript it stays hidden (src/app.html) until the studio has taken its
	// place, and shows only if the studio can't be loaded.
	import { onMount, type Component } from 'svelte';
	import { browser } from '$app/env';
	import { resolve } from '$app/paths';
	import { t } from '../lib/i18n/i18n.svelte';
	import Bars from '../lib/ui/Bars.svelte';
	import { holdFor, READY_ATTRIBUTE } from '../lib/ui/hold';
	import { forwardTo } from './forward';
	import GitHubLink from './GitHubLink.svelte';
	import SiteFooter from './SiteFooter.svelte';

	/** Once its component is there, the studio has this long to say that it can be seen. */
	const PATIENCE = 4000;

	let Studio = $state.raw<Component<{ onready: () => void }> | null>(null);
	let failed = $state(false);
	/** Come from another page of the app: nothing was prerendered here, so nothing shows meanwhile. */
	const within = browser && document.documentElement.hasAttribute(READY_ATTRIBUTE);

	let seen: () => void;
	const ready = new Promise<void>((resolve) => (seen = resolve));

	async function open() {
		try {
			Studio = (await import('../lib/studio/ui/Studio.svelte')).default;
		} catch (e) {
			console.error(e);
			failed = true;
			return;
		}
		await Promise.race([ready, new Promise((r) => setTimeout(r, PATIENCE))]);
	}

	/** A share link: on to Quick song. A load of its own, so that the form starts with the song. */
	function forward(): boolean {
		const to = forwardTo(location, resolve('/'));
		if (to) location.replace(to);
		return to !== null;
	}

	onMount(() => {
		if (forward()) return;
		holdFor(open());
		addEventListener('hashchange', forward);
		return () => removeEventListener('hashchange', forward);
	});

	const TABS = ['Song', 'Stems', 'Record', 'Levels', 'Export'] as const;
</script>

{#if Studio}
	<Studio onready={() => seen()} />
{:else if failed || !within}
	<div class="page">
		<header>
			<div class="brand">
				<span class="mark" aria-hidden="true"><i></i><i></i><i></i><i></i></span>
				<span class="wordmark">YuE2</span>
			</div>
			<nav>
				<a class="quick" href={resolve('/quick')}>{t('about.quick')}</a>
				<GitHubLink />
			</nav>
		</header>

		<noscript><p class="notice">{t('about.noScript')}</p></noscript>
		{#if failed}
			<div class="notice error" role="alert">
				<span class="led bad" aria-hidden="true"></span>
				<span>
					{t('about.failed')}
					<button type="button" class="ghost small" onclick={() => location.reload()}>
						{t('about.tryAgain')}
					</button>
				</span>
			</div>
		{/if}

		<main>
			<section class="hero" aria-labelledby="about-title">
				<div class="copy">
					<h1 id="about-title">
						<span>{t('about.line1')}</span>
						<span class="l2">{t('about.line2')}</span>
					</h1>
					<p class="lede">{t('about.lede')}</p>
				</div>
				<div class="skyline" aria-hidden="true"><Bars count={88} tone="ghost" seed={11} /></div>
			</section>

			<section aria-labelledby="about-tabs">
				<h2 id="about-tabs">{t('about.tabs')}</h2>
				<ol class="tabs-list">
					{#each TABS as tab (tab)}
						<li>
							<h3>{t(`about.tab${tab}`)}</h3>
							<p>{t(`about.tab${tab}Text`)}</p>
						</li>
					{/each}
				</ol>
			</section>

			<div class="two">
				<section aria-labelledby="about-quick">
					<h2 id="about-quick">{t('about.quickTitle')}</h2>
					<p>{t('about.quickText')}</p>
					<a class="button" href={resolve('/quick')}>{t('about.quickLink')}</a>
				</section>
				<section aria-labelledby="about-needs">
					<h2 id="about-needs">{t('about.needsTitle')}</h2>
					<p>{t('about.needs')}</p>
				</section>
			</div>
		</main>

		<SiteFooter />
	</div>
{/if}

<style>
	.page {
		max-width: 1380px;
		margin: 0 auto;
		padding: 18px 28px 48px;
		display: grid;
		gap: 22px;
	}
	header {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 14px;
	}
	.brand {
		display: flex;
		align-items: center;
		gap: 11px;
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
	nav {
		display: flex;
		align-items: center;
		gap: 6px;
	}
	.quick {
		padding: 7px 10px;
		border-radius: 10px;
		color: var(--muted);
		font-size: 0.85rem;
		text-decoration: none;
	}
	.quick:hover {
		color: var(--text);
		background: var(--panel-2);
	}

	main {
		display: grid;
		gap: 44px;
	}
	.hero {
		position: relative;
		padding: 34px 0 30px;
		overflow: hidden;
		isolation: isolate;
	}
	.copy {
		position: relative;
		z-index: 1;
		max-width: 920px;
	}
	h1 {
		font-family: var(--display);
		font-weight: 800;
		font-size: clamp(2.1rem, 5.2vw, 4.3rem);
		line-height: 1;
		letter-spacing: -0.035em;
		word-spacing: 0.08em;
	}
	h1 span {
		display: block;
	}
	.l2 {
		color: var(--signal);
	}
	.lede {
		margin-top: 22px;
		max-width: 600px;
		font-size: 1.02rem;
		line-height: 1.6;
		color: var(--muted);
	}
	.skyline {
		position: absolute;
		z-index: 0;
		right: -10px;
		bottom: 0;
		width: min(640px, 52%);
		height: 78%;
		opacity: 0.85;
		mask-image: linear-gradient(90deg, transparent, #000 40%);
	}

	h2 {
		font-size: 1.15rem;
	}
	/* the tabs side by side as they stand in the studio, hairlines between them */
	.tabs-list {
		list-style: none;
		margin: 18px 0 0;
		padding: 0;
		display: grid;
		grid-template-columns: repeat(5, minmax(0, 1fr));
		border-top: 1px solid var(--line-2);
	}
	.tabs-list li {
		padding: 18px 20px 4px;
		border-left: 1px solid var(--line);
	}
	.tabs-list li:first-child {
		padding-left: 0;
		border-left: 0;
	}
	h3 {
		font-size: 1rem;
	}
	.tabs-list p,
	.two p {
		margin-top: 8px;
		font-size: 0.9rem;
		line-height: 1.6;
		color: var(--muted);
	}
	.two {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		gap: 20px 48px;
		max-width: 920px;
	}
	.two .button {
		margin-top: 14px;
	}

	@media (max-width: 1023px) {
		.tabs-list,
		.two {
			grid-template-columns: minmax(0, 1fr);
		}
		.tabs-list li,
		.tabs-list li:first-child {
			padding: 14px 0;
			border-left: 0;
			border-bottom: 1px solid var(--line);
		}
	}
	@media (max-width: 720px) {
		.page {
			padding: 14px 14px 32px;
		}
		.hero {
			padding: 18px 0 22px;
		}
		.skyline {
			width: 100%;
			height: 40%;
			opacity: 0.5;
		}
	}
</style>
