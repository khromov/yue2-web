<!--
	A menu of things to do, from a key or under the pointer (`at`). Arrows, the first letters, Home,
	End, Enter; Escape or Tab closes it.
-->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import Icon from './Icon.svelte';
	import { isItem, type MenuEntry, type MenuItem } from './menu';
	import type { Align, Side } from './place';
	import type { TriggerProps } from './popover';
	import Popover from './Popover.svelte';
	import { indexAfterKey, indexTyped } from './roving';
	import Shortcut from './Shortcut.svelte';

	let {
		label,
		entries,
		open = $bindable(false),
		side,
		align,
		at,
		anchor,
		trigger,
		onclose
	}: {
		label: string;
		entries: readonly MenuEntry[];
		open?: boolean;
		side?: Side;
		align?: Align;
		at?: { x: number; y: number } | null;
		anchor?: HTMLElement;
		trigger?: Snippet<[TriggerProps]>;
		onclose?: () => void;
	} = $props();

	const items = $derived(entries.filter(isItem));
	/** Room for the ticks when any item has one, for the icons likewise: the words line up. */
	const ticks = $derived(items.some((i) => i.checked !== undefined));
	const icons = $derived(items.some((i) => i.icon));

	let list: HTMLElement | undefined = $state();
	let typed = '';
	let typedAt = 0;

	const buttons = () => [...(list?.querySelectorAll('button') ?? [])];
	const current = () => buttons().indexOf(document.activeElement as HTMLButtonElement);
	const focus = (i: number | null) => {
		if (i !== null) buttons()[i]?.focus();
	};

	function key(e: KeyboardEvent) {
		if (e.key === 'Tab') {
			e.preventDefault();
			open = false;
			return;
		}
		const next = indexAfterKey(e.key, current(), items.length);
		if (next !== null) {
			e.preventDefault();
			focus(next);
		} else if (e.key.length === 1 && e.key !== ' ' && !e.metaKey && !e.ctrlKey && !e.altKey) {
			e.preventDefault();
			typed = e.timeStamp - typedAt < 700 ? typed + e.key : e.key;
			typedAt = e.timeStamp;
			focus(
				indexTyped(
					typed,
					current(),
					items.map((i) => i.label)
				)
			);
		}
		e.stopPropagation();
	}

	function select(item: MenuItem) {
		if (item.disabled) return;
		open = false;
		item.onselect();
	}

	/** The chosen one first, else the first that can be used. */
	function opened(panel: HTMLElement) {
		const at = items.findIndex((i) => i.checked);
		const first = at >= 0 ? at : items.findIndex((i) => !i.disabled);
		if (first >= 0) focus(first);
		else panel.focus();
	}
</script>

{#snippet children()}
	<div class="menu" bind:this={list} role="presentation">
		{#each entries as entry, i (i)}
			{#if entry === null}
				<hr />
			{:else if !isItem(entry)}
				<p class="heading" role="presentation">{entry.heading}</p>
			{:else}
				<button
					type="button"
					role={entry.checked === undefined ? 'menuitem' : 'menuitemradio'}
					aria-checked={entry.checked}
					aria-disabled={entry.disabled || undefined}
					class={{ danger: entry.danger, off: entry.disabled }}
					tabindex="-1"
					onclick={() => select(entry)}
					onpointermove={(e) => e.currentTarget.focus()}
				>
					{#if ticks}
						<span class="tick">
							{#if entry.checked}<Icon name="check" size={15} />{/if}
						</span>
					{/if}
					{#if icons}
						<span class={['icon', { stem: entry.stem }]} data-stem={entry.stem}>
							{#if entry.icon}<Icon name={entry.icon} size={17} />{/if}
						</span>
					{/if}
					<span class="words">
						<span>{entry.label}</span>
						{#if entry.note}<small>{entry.note}</small>{/if}
					</span>
					{#if entry.shortcut}<Shortcut keys={entry.shortcut} />{/if}
				</button>
			{/if}
		{/each}
	</div>
{/snippet}

<Popover
	{label}
	bind:open
	role="menu"
	{side}
	{align}
	{at}
	{anchor}
	{trigger}
	padded={false}
	onopen={opened}
	onkeydown={key}
	{onclose}
	{children}
/>

<style>
	.menu {
		display: grid;
		min-width: 190px;
	}
	button {
		display: flex;
		align-items: center;
		gap: 9px;
		width: 100%;
		min-height: 32px;
		padding: 5px 9px;
		border: 0;
		border-radius: 7px;
		background: none;
		box-shadow: none;
		color: var(--text);
		font-size: 0.84rem;
		font-weight: 500;
		text-align: left;
	}
	button:hover:not(:disabled) {
		background: none;
	}
	button:active:not(:disabled) {
		transform: none;
	}
	/* one place, for the pointer and the arrows alike */
	button:focus,
	button:focus:hover:not(:disabled) {
		outline: none;
		background: #30303a;
	}
	button:focus-visible {
		box-shadow: inset 0 0 0 1.5px var(--signal);
	}
	.words {
		flex: 1;
		display: grid;
		line-height: 1.35;
	}
	small {
		font-size: 0.74rem;
		font-weight: 400;
		color: var(--muted);
	}
	.tick,
	.icon {
		width: 17px;
		flex: none;
		color: var(--muted);
	}
	.tick {
		color: var(--signal);
	}
	.icon.stem {
		color: var(--stem);
	}
	.danger,
	.danger .icon {
		color: var(--err);
	}
	.off .words > span,
	.off .icon {
		opacity: 0.45;
	}
	.off {
		cursor: not-allowed;
	}
	.heading {
		padding: 7px 9px 4px;
		font-size: 0.74rem;
		font-weight: 600;
		color: var(--faint);
	}
	hr {
		width: calc(100% - 12px);
		margin: 5px 6px;
		border: 0;
		border-top: 1px solid var(--line-2);
	}
</style>
