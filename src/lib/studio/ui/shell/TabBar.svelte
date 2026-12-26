<!--
	The pages of the studio along the bottom, in the order a song is made and always all there. Set
	apart at the end: Quick song, which is another page, and Settings.
-->
<script lang="ts">
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { shellTexts } from '../../i18n/shell';
	import { writeAddress, type TabId } from '../../state/address';
	import { studio } from '../../state/studio.svelte';
	import Icon from '../kit/Icon.svelte';
	import IconButton from '../kit/IconButton.svelte';
	import { indexAfterKey } from '../kit/roving';
	import { openKeys } from './frame.svelte';
	import NewsLine from './NewsLine.svelte';
	import { STEPS, TAB_ICONS } from './tabs';

	const { t } = shellTexts;
	const { view } = studio;

	/** The arrows go along the tabs, Enter opens one: opening is a step in the browser's history. */
	function key(e: KeyboardEvent & { currentTarget: HTMLElement }) {
		const tabs = [...e.currentTarget.querySelectorAll<HTMLElement>('[role="tab"]')];
		const at = tabs.indexOf(document.activeElement as HTMLElement);
		const next = indexAfterKey(e.key, at, tabs.length);
		if (at < 0 || next === null) return;
		e.preventDefault();
		tabs[next].focus();
	}

	/** The rest of the address goes along (?mock, a model mirror). */
	const rest = $derived(
		writeAddress(page.url.search, { tab: null, project: null }) as '' | `?${string}`
	);
</script>

{#snippet tab(id: TabId, shortcut?: number)}
	<button
		type="button"
		role="tab"
		id={`studio-tab-${id}`}
		class={{ on: view.tab === id }}
		aria-selected={view.tab === id}
		aria-controls="studio-panel"
		aria-keyshortcuts={shortcut?.toString()}
		tabindex={view.tab === id ? 0 : -1}
		title={shortcut ? `${t(`tab.${id}`)} (${shortcut})` : undefined}
		onclick={() => view.setTab(id)}
	>
		<Icon name={TAB_ICONS[id]} size={20} />
		<span>{t(`tab.${id}`)}</span>
	</button>
{/snippet}

<nav aria-label={t('tabs')}>
	<div class="help">
		<IconButton label={t('keys')} shortcut="?" onclick={openKeys}>?</IconButton>
		<NewsLine />
	</div>
	<!-- the tabs and Settings are one list; the link between them stands outside it -->
	<div
		class="list"
		role="tablist"
		tabindex="-1"
		aria-label={t('tabs')}
		aria-orientation="horizontal"
		onkeydown={key}
	>
		<div class="steps" role="presentation">
			{#each STEPS as id, i (id)}{@render tab(id, i + 1)}{/each}
		</div>
		<div class="settings" role="presentation">{@render tab('settings')}</div>
	</div>
	<a class="quick" href={resolve(`/quick${rest}`)}>
		<Icon name="quick" size={20} />
		<span>{t('tab.quick')}</span>
	</a>
</nav>

<style>
	nav {
		display: grid;
		grid-template-columns: 1fr auto 1fr;
		align-items: stretch;
		height: 54px;
		padding: 0 12px;
		border-top: 1px solid var(--line);
		background: var(--bg-2);
	}
	.help {
		position: relative;
		grid-area: 1 / 1;
		display: flex;
		align-items: center;
		gap: 10px;
		min-width: 0;
	}
	.list {
		display: grid;
		grid-area: 1 / 1 / 2 / 4;
		grid-template-columns: subgrid;
		pointer-events: none;
	}
	.steps {
		grid-column: 2;
		display: flex;
	}
	.settings {
		grid-column: 3;
		justify-self: end;
		display: flex;
	}
	.quick {
		grid-area: 1 / 3;
		justify-self: end;
		/* the width of Settings, with a hairline between */
		margin-right: 122px;
	}
	button,
	.quick {
		position: relative;
		display: grid;
		justify-items: center;
		align-content: center;
		gap: 3px;
		min-width: 104px;
		padding: 0 12px;
		border: 0;
		border-radius: 0;
		background: none;
		box-shadow: none;
		font-size: 0.74rem;
		font-weight: 550;
		line-height: 1.2;
		text-decoration: none;
		white-space: nowrap;
		color: var(--muted);
		pointer-events: auto;
	}
	button:hover:not(:disabled),
	.quick:hover {
		background: var(--panel);
		color: var(--text);
	}
	button:active:not(:disabled) {
		transform: none;
	}
	button:focus-visible,
	.quick:focus-visible {
		outline-offset: -3px;
		border-radius: 8px;
	}
	.settings button {
		width: 122px;
	}
	/* chosen: a line where the page above meets its tab */
	button::before {
		content: '';
		position: absolute;
		inset: -1px 0 auto;
		height: 2px;
	}
	.on,
	.on:hover:not(:disabled) {
		background: none;
		color: var(--text);
	}
	.on::before {
		background: var(--signal);
	}
	.on :global(svg) {
		color: var(--signal);
	}
	@media (max-width: 1200px) {
		button,
		.quick {
			min-width: 88px;
			padding: 0 8px;
		}
		.settings button {
			width: 112px;
		}
		.quick {
			margin-right: 112px;
		}
	}
</style>
