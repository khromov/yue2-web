<!--
	A small key with an icon (or a letter or two as its content). `label` names it for everybody: a
	screen reader, and the tip under the pointer with the shortcut. With `pressed` it is a switch;
	`tone` says what being on means. With `why` it can't be used now: it stays where it is, can still
	be reached, and its tip says the reason.
-->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { HTMLButtonAttributes } from 'svelte/elements';
	import Icon from './Icon.svelte';
	import type { IconName } from './icons';
	import { platform } from './platform.svelte';
	import { ariaShortcut, shortcutText } from './shortcuts';

	interface Props extends Omit<HTMLButtonAttributes, 'type' | 'aria-label' | 'title'> {
		label: string;
		icon?: IconName;
		size?: 's' | 'm' | 'l';
		/** A key with a face of its own instead of a bare icon. */
		face?: boolean;
		pressed?: boolean;
		/**
		 * What being on means: chosen or running (lime), recording (coral), or something taken away
		 * (mute: a light key).
		 */
		tone?: 'signal' | 'record' | 'quiet';
		shortcut?: string;
		/** Why it can't be used now. */
		why?: string | null | false;
		element?: HTMLButtonElement;
		children?: Snippet;
	}

	let {
		label,
		icon,
		size = 'm',
		face = false,
		pressed,
		tone = 'signal',
		shortcut,
		why,
		element = $bindable(),
		children,
		onclick,
		...rest
	}: Props = $props();

	$effect(platform.look);
	const tip = $derived(
		(shortcut ? `${label} (${shortcutText(shortcut, platform.mac)})` : label) +
			(why ? `\n${why}` : '')
	);
</script>

<button
	{...rest}
	bind:this={element}
	type="button"
	class={['key', size, tone, { face, on: pressed, off: !!why }, rest.class]}
	aria-label={why ? `${label}. ${why}` : label}
	aria-pressed={pressed}
	aria-disabled={why ? true : undefined}
	aria-keyshortcuts={shortcut ? ariaShortcut(shortcut, platform.mac) : undefined}
	title={tip}
	onclick={(e) => {
		if (!why) onclick?.(e);
	}}
>
	{#if icon}<Icon name={icon} size={size === 's' ? 16 : size === 'm' ? 18 : 22} />{/if}
	{@render children?.()}
</button>

<style>
	.key {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: 5px;
		min-width: var(--control);
		height: var(--control);
		padding: 0 6px;
		border: 1px solid transparent;
		border-radius: var(--key-radius);
		background: transparent;
		box-shadow: none;
		color: var(--muted);
		font-size: 0.78rem;
		font-weight: 650;
		line-height: 1;
	}
	.key.s {
		min-width: var(--control-s);
		height: var(--control-s);
		padding: 0 3px;
		border-radius: 6px;
		font-size: 0.7rem;
	}
	.key.l {
		min-width: var(--control-l);
		height: var(--control-l);
		padding: 0 10px;
		border-radius: 10px;
	}
	.key:hover:not(:disabled) {
		background: var(--panel-3);
		border-color: transparent;
		color: var(--text);
	}
	.key.face {
		border-color: var(--line-2);
		background: linear-gradient(180deg, #23232a, #1b1b21);
		box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.06);
		color: var(--text);
	}
	.key.face:hover:not(:disabled) {
		border-color: #4a4a55;
		background: linear-gradient(180deg, #2a2a32, #212128);
	}

	.key.on,
	.key.on:hover:not(:disabled) {
		border-color: var(--signal-line);
		background: var(--signal-soft);
		color: var(--signal);
	}
	.key.on.record,
	.key.on.record:hover:not(:disabled) {
		border-color: transparent;
		background: var(--record);
		color: #1f0503;
	}
	/* recording is news before it is on: the key itself is red */
	.key.record:not(.on),
	.key.record:not(.on):hover:not(:disabled) {
		color: var(--record);
	}
	.key.on.quiet,
	.key.on.quiet:hover:not(:disabled) {
		border-color: transparent;
		background: var(--text);
		color: var(--bg);
	}

	.key.off,
	.key.off:hover:not(:disabled) {
		background: transparent;
		border-color: transparent;
		color: var(--muted);
		opacity: 0.42;
		cursor: not-allowed;
	}
	.key.off:active {
		transform: none;
	}
</style>
