<!--
	The Settings page: everything about how the studio works, in one place. Its groups stand under each
	other; the list beside them leads to each, and the field above it finds a single setting by any
	word on it. What is changed holds at once.
-->
<script lang="ts">
	import { commonTexts } from '../../i18n/common';
	import { settingsTexts } from '../../i18n/settings';
	import { studio } from '../../state/studio.svelte';
	import Empty from '../kit/Empty.svelte';
	import Icon from '../kit/Icon.svelte';
	import IconButton from '../kit/IconButton.svelte';
	import { typesIn } from '../kit/shortcuts';
	import { toasts } from '../kit/toast-list.svelte';
	import About from './About.svelte';
	import Fine from './Fine.svelte';
	import { Finder, groupName, GROUPS, setFinder, type GroupId } from './finder.svelte';
	import { asked } from './go.svelte';
	import Language from './Language.svelte';
	import Making from './Making.svelte';
	import Model from './Model.svelte';
	import Place from './Place.svelte';
	import Playing from './Playing.svelte';
	import { Shelf } from './shelf.svelte';
	import Stems from './Stems.svelte';
	import Storage from './Storage.svelte';

	const { t } = settingsTexts;
	const { setup } = studio;
	const finder = setFinder(new Finder());
	const shelf = new Shelf();

	let field: HTMLInputElement;

	// -------------------------------------------------------------------------------- the list

	/** The group being read: the last one to have come into the upper part of the window. */
	let current = $state<GroupId>(GROUPS[0]);
	function reading(groups: HTMLElement) {
		// what scrolls is the page of the tab, or the window
		let root: HTMLElement | null = groups.parentElement;
		while (root && !/auto|scroll/.test(getComputedStyle(root).overflowY)) root = root.parentElement;
		const seen = new IntersectionObserver(
			(entries) => {
				for (const e of entries)
					if (e.isIntersecting) current = e.target.id.replace('settings-', '') as GroupId;
			},
			{ root, rootMargin: '-20% 0px -79% 0px' }
		);
		for (const section of groups.querySelectorAll('section')) seen.observe(section);
		return () => seen.disconnect();
	}

	function go(id: GroupId) {
		const section = document.getElementById(`settings-${id}`);
		section?.scrollIntoView({ block: 'start' });
		section?.querySelector('h3')?.focus({ preventScroll: true });
		current = id;
	}
	// somebody asked for a group from another page of the studio
	$effect(() => {
		if (!asked.group) return;
		const group = asked.take();
		finder.query = '';
		// after the shell has put the page where it was scrolled to last
		if (group) setTimeout(() => go(group));
	});

	/** "/" leads to the field, as on many pages; not while something is typed. */
	function slash(e: KeyboardEvent) {
		if (e.key !== '/' || e.metaKey || e.ctrlKey || e.altKey || typesIn(e.target)) return;
		e.preventDefault();
		field.focus();
	}

	// -------------------------------------------------------------------------------- resetting

	function resetAll() {
		const before = setup.values;
		setup.reset();
		toasts.show({
			text: () => t('resetAllDone'),
			action: {
				label: () => commonTexts.t('undo'),
				run: () => setup.set(before)
			}
		});
	}
</script>

<svelte:window onkeydown={slash} />

<div class="settings">
	<div class="inner">
		<aside>
			<h2>{t('title')}</h2>
			<div class="search" role="search">
				<Icon name="search" size={16} />
				<input
					bind:this={field}
					bind:value={finder.query}
					type="text"
					autocomplete="off"
					spellcheck="false"
					placeholder={t('search')}
					aria-label={t('search')}
					aria-keyshortcuts="/"
					onkeydown={(e) => {
						if (e.key === 'Escape') finder.query = '';
					}}
				/>
				{#if finder.query}
					<IconButton
						icon="close"
						size="s"
						label={t('clearSearch')}
						onclick={() => {
							finder.query = '';
							field.focus();
						}}
					/>
				{/if}
			</div>
			<p class="sr-only" role="status">
				{#if finder.active}{t('found', { count: finder.count })}{/if}
			</p>
			<nav aria-label={t('groups')}>
				{#each GROUPS as id (id)}
					<button
						type="button"
						aria-current={current === id && !finder.active ? 'true' : undefined}
						disabled={!finder.showsGroup(id)}
						onclick={() => go(id)}
					>
						{groupName(id)}
					</button>
				{/each}
			</nav>
			{#if setup.changed}
				<button type="button" class="ghost small all" onclick={resetAll}>{t('resetAll')}</button>
			{/if}
		</aside>

		<div class="groups" {@attach reading}>
			{#if setup.mock && !finder.active}
				<p class="mock"><Icon name="info" size={16} />{t('mock')}</p>
			{/if}
			<Place />
			<Model {shelf} />
			<Stems {shelf} />
			<Making />
			<Fine />
			<Playing {shelf} />
			<Storage {shelf} />
			<Language />
			<About />
			{#if finder.active && !finder.count}
				<Empty title={t('nothing', { query: finder.query.trim() })} icon="search">
					{t('nothingText')}
				</Empty>
			{/if}
		</div>
	</div>
</div>

<style>
	.settings {
		container: settings-page / inline-size;
	}
	.inner {
		display: grid;
		grid-template-columns: 216px minmax(0, 820px);
		justify-content: center;
		gap: 48px;
		padding: 32px 32px 0;
	}
	aside {
		position: sticky;
		top: 32px;
		align-self: start;
		display: grid;
		gap: 14px;
	}
	h2 {
		font-family: var(--display);
		font-size: 1.35rem;
		font-weight: 650;
		letter-spacing: -0.03em;
	}
	.search {
		position: relative;
		display: flex;
		align-items: center;
	}
	.search > :global(svg) {
		position: absolute;
		left: 10px;
		color: var(--faint);
		pointer-events: none;
	}
	.search input {
		padding: 7px 34px 7px 33px;
		font-size: 0.84rem;
	}
	.search > :global(button) {
		position: absolute;
		right: 5px;
	}
	nav {
		display: grid;
		gap: 1px;
		margin: 0 -10px;
	}
	nav button {
		position: relative;
		min-height: 32px;
		padding: 5px 10px;
		border: 0;
		border-radius: var(--key-radius);
		background: none;
		box-shadow: none;
		color: var(--muted);
		font-size: 0.86rem;
		font-weight: 500;
		line-height: 1.3;
		text-align: left;
	}
	nav button:hover:not(:disabled) {
		background: var(--panel-2);
		color: var(--text);
	}
	nav button:active:not(:disabled) {
		transform: none;
	}
	nav button[aria-current],
	nav button[aria-current]:hover:not(:disabled) {
		background: var(--panel-3);
		color: var(--text);
	}
	.all {
		justify-self: start;
		margin-left: -10px;
	}
	.groups {
		container: settings / inline-size;
		display: grid;
		align-content: start;
		gap: 36px;
		/* so that the last groups can come up to where the list says they are */
		padding-bottom: 30vh;
	}
	.mock {
		display: flex;
		gap: 9px;
		font-size: 0.82rem;
		line-height: 1.5;
		color: var(--muted);
	}
	.mock :global(svg) {
		margin-top: 2px;
	}
	@container settings-page (max-width: 860px) {
		.inner {
			grid-template-columns: minmax(0, 1fr);
			gap: 24px;
			padding: 24px 20px 0;
		}
		aside {
			position: static;
		}
		nav {
			display: flex;
			flex-wrap: wrap;
		}
	}
</style>
