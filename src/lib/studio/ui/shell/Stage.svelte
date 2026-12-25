<!--
	The tab that is open. Each is loaded when it is first wanted and leaves the page when another one
	is opened, so that nothing of it goes on unseen; where it was scrolled to is kept (scroll.ts). One
	that breaks takes nothing else with it.
-->
<script lang="ts">
	import { tick, type Component } from 'svelte';
	import { commonTexts } from '../../i18n/common';
	import { shellTexts } from '../../i18n/shell';
	import type { TabId } from '../../state/address';
	import { studio } from '../../state/studio.svelte';
	import Empty from '../kit/Empty.svelte';
	import { ScrollKeeper } from './scroll';
	import { loadTab, tabThere } from './tabs';

	let { onfirst }: { /** The first tab is on the page, or can't be. */ onfirst: () => void } =
		$props();

	const { t } = shellTexts;
	const keeper = new ScrollKeeper();

	let stage: HTMLElement;
	/** null while it is on its way: usually not for long enough to say so. */
	let shown = $state.raw<{ tab: TabId; Tab: Component } | null>(null);
	let failed = $state(false);

	async function open(tab: TabId) {
		failed = false;
		const there = tabThere(tab);
		if (there) shown = { tab, Tab: there };
		else {
			try {
				const Tab = await loadTab(tab);
				if (studio.view.tab !== tab) return;
				shown = { tab, Tab };
			} catch (e) {
				console.error(e);
				if (studio.view.tab !== tab) return;
				shown = null;
				failed = true;
			}
		}
		await tick();
		// the stage left meanwhile: the window was made narrow, or another page opened
		if (!stage) return;
		keeper.restore(tab, [stage, ...stage.querySelectorAll<HTMLElement>('[data-keep-scroll]')]);
		onfirst();
	}

	$effect(() => void open(studio.view.tab));

	// another song begins at the top
	let songId: string | null = null;
	$effect(() => {
		const { id } = studio.project;
		if (songId !== null && songId !== id) {
			keeper.forget();
			stage.scrollTop = 0;
		}
		songId = id;
	});

	/** Scrolling doesn't bubble: caught on its way down. */
	function scrolled(e: Event) {
		const el = e.target as HTMLElement;
		if (shown && (el === stage || el.dataset?.keepScroll !== undefined)) keeper.keep(shown.tab, el);
	}
</script>

<div
	class="stage"
	bind:this={stage}
	id="studio-panel"
	role="tabpanel"
	aria-labelledby={`studio-tab-${studio.view.tab}`}
	tabindex="-1"
	onscrollcapture={scrolled}
>
	{#if failed}
		<div class="message">
			<Empty title={t('tab.failed')} icon="warning">
				{t('tab.failedText')}
				{#snippet actions()}
					<button type="button" onclick={() => open(studio.view.tab)}>
						{commonTexts.t('tryAgain')}
					</button>
				{/snippet}
			</Empty>
		</div>
	{:else if shown}
		{#key shown.tab}
			{@const { Tab } = shown}
			<svelte:boundary onerror={(e) => console.error(e)}>
				<Tab />
				{#snippet failed(error, reset)}
					<div class="message">
						<Empty title={t('tab.broken')} icon="error">
							{t('tab.brokenText')}
							{#if error instanceof Error}<small class="mono" lang="en">{error.message}</small>{/if}
							{#snippet actions()}
								<button type="button" onclick={reset}>{commonTexts.t('tryAgain')}</button>
							{/snippet}
						</Empty>
					</div>
				{/snippet}
			</svelte:boundary>
		{/key}
	{/if}
</div>

<style>
	.stage {
		position: relative;
		flex: 1;
		min-height: 0;
		overflow: auto;
		display: flex;
		flex-direction: column;
		background: var(--bg);
		scrollbar-color: var(--line-2) transparent;
	}
	.stage:focus-visible {
		outline-offset: -2px;
	}
	.message {
		display: grid;
	}
	.message small {
		display: block;
		margin-top: 10px;
		font-size: 0.76rem;
		color: var(--faint);
		overflow-wrap: anywhere;
	}
	/* a tab fills the page at least */
	.stage > :global(*) {
		flex: 1 0 auto;
	}
</style>
