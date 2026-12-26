<!--
	Takes to choose among in the panel, one below the other: listen to each in the song, press its name to
	have it there.
-->
<script module lang="ts">
	export interface TakeItem {
		id: string;
		/** Beside "Take 2": when it was made, or what it is. */
		small: string;
		/** What the song has. */
		plays: boolean;
		/** It is listened to now. */
		heard: boolean;
		listenLabel: string;
		onlisten: () => void;
		/** What a press does, where the name alone doesn't say it. */
		useLabel?: string;
		onuse: () => unknown;
	}
</script>

<script lang="ts">
	import { commonTexts } from '../../i18n/common';
	import { studio } from '../../state/studio.svelte';
	import Icon from '../kit/Icon.svelte';
	import IconButton from '../kit/IconButton.svelte';
	import Menu from '../kit/Menu.svelte';
	import type { MenuEntry } from '../kit/menu';

	let {
		items,
		entries,
		moreLabel
	}: {
		items: readonly TakeItem[];
		/** What else can be done with one, by its id. */
		entries?: (id: string) => MenuEntry[];
		moreLabel?: (n: number) => string;
	} = $props();

	const { t: c } = commonTexts;
</script>

<ul>
	{#each items as item, i (item.id)}
		{@const name = c('take', { n: i + 1 })}
		<li class={{ plays: item.plays }}>
			<IconButton
				size="s"
				icon={item.heard ? 'stop' : 'play'}
				label={item.listenLabel}
				pressed={item.heard}
				onclick={item.onlisten}
			/>
			<button
				type="button"
				class="choose"
				aria-pressed={item.plays}
				title={item.useLabel}
				disabled={!studio.canEdit}
				onclick={item.onuse}
			>
				<b>{name}</b>
				<small>{item.small}</small>
				{#if item.plays}<Icon name="check" size={15} />{/if}
			</button>
			{#if entries}
				<Menu label={name} entries={entries(item.id)} align="end">
					{#snippet trigger(props)}
						<IconButton {...props} size="s" icon="more" label={moreLabel?.(i + 1) ?? name} />
					{/snippet}
				</Menu>
			{/if}
		</li>
	{/each}
</ul>

<style>
	ul {
		display: grid;
		gap: 2px;
		max-height: 190px;
		margin: 0 -6px;
		padding: 0;
		overflow: auto;
		list-style: none;
	}
	li {
		display: flex;
		align-items: center;
		gap: 2px;
	}
	.choose {
		flex: 1;
		display: flex;
		align-items: center;
		gap: 8px;
		min-width: 0;
		min-height: 30px;
		padding: 0 8px;
		border: 0;
		border-radius: 7px;
		background: none;
		box-shadow: none;
		text-align: left;
	}
	.choose:hover:not(:disabled) {
		border-color: transparent;
		background: var(--panel-3);
	}
	b {
		font-size: 0.84rem;
		font-weight: 600;
		white-space: nowrap;
	}
	small {
		flex: 1;
		overflow: hidden;
		font-size: 0.76rem;
		font-weight: 400;
		text-overflow: ellipsis;
		white-space: nowrap;
		color: var(--muted);
	}
	.plays .choose {
		background: var(--panel-3);
	}
	.plays .choose :global(svg) {
		flex: none;
		color: var(--signal);
	}
</style>
