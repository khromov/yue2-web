<!--
	One of a few, side by side: a radio group as a row of keys. Tab reaches the chosen one, the arrows
	choose. `quiet` for a choice that shouldn't look like a control of its own (inside a bar).
-->
<script lang="ts" generics="T extends string | number">
	import Icon from './Icon.svelte';
	import type { IconName } from './icons';
	import { indexAfterKey } from './roving';

	let {
		label,
		options,
		value = $bindable(),
		size = 'm',
		stretch = false,
		disabled = false,
		onchange
	}: {
		/** What is chosen here; shown to screen readers. */
		label: string;
		options: readonly {
			value: T;
			label: string;
			icon?: IconName;
			/** Only the icon shows; the label names it. */
			iconOnly?: boolean;
			disabled?: boolean;
			/** The tip: what it means, or why it can't be chosen. */
			note?: string;
		}[];
		value: T;
		size?: 's' | 'm';
		/** As wide as its place, the keys alike. */
		stretch?: boolean;
		disabled?: boolean;
		onchange?: (value: T) => void;
	} = $props();

	const chosen = $derived(options.findIndex((o) => o.value === value));
	/** Where Tab goes: the chosen one, else the first that can be. */
	const stop = $derived(chosen >= 0 ? chosen : options.findIndex((o) => !o.disabled));

	function choose(v: T) {
		if (v === value) return;
		value = v;
		onchange?.(v);
	}

	function key(e: KeyboardEvent & { currentTarget: HTMLElement }) {
		const next = indexAfterKey(e.key, stop, options.length, (i) => !!options[i].disabled);
		if (next === null) return;
		e.preventDefault();
		e.currentTarget.querySelectorAll('button')[next].focus();
		choose(options[next].value);
	}
</script>

<div
	class={['row', size, { stretch }]}
	role="radiogroup"
	aria-label={label}
	tabindex="-1"
	onkeydown={key}
>
	{#each options as o, i (o.value)}
		<button
			type="button"
			role="radio"
			aria-checked={o.value === value}
			aria-label={o.iconOnly ? o.label : undefined}
			title={o.note ?? (o.iconOnly ? o.label : undefined)}
			class={{ on: o.value === value }}
			tabindex={i === stop ? 0 : -1}
			disabled={disabled || o.disabled}
			onclick={() => choose(o.value)}
		>
			{#if o.icon}<Icon name={o.icon} size={16} />{/if}
			{#if !o.iconOnly}{o.label}{/if}
		</button>
	{/each}
</div>

<style>
	.row {
		display: inline-flex;
		gap: 2px;
		padding: 3px;
		border: 1px solid var(--line);
		border-radius: 9px;
		background: var(--bg-2);
	}
	.row.stretch {
		display: flex;
	}
	.stretch button {
		flex: 1;
	}
	button {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: 6px;
		min-height: 28px;
		padding: 0 12px;
		border: 1px solid transparent;
		border-radius: 6px;
		background: transparent;
		box-shadow: none;
		color: var(--muted);
		font-size: 0.8rem;
		white-space: nowrap;
	}
	.s button {
		min-height: 24px;
		padding: 0 9px;
		font-size: 0.75rem;
	}
	button:hover:not(:disabled) {
		border-color: transparent;
		background: var(--panel-2);
		color: var(--text);
	}
	button:active:not(:disabled) {
		transform: none;
	}
	button.on,
	button.on:hover:not(:disabled) {
		border-color: var(--line-2);
		background: var(--panel-3);
		color: var(--text);
		box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.07);
	}
</style>
