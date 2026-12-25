<!--
	A place with nothing in it yet: what will be here, why that is good, and the one or two things that
	fill it.
-->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import Icon from './Icon.svelte';
	import type { IconName } from './icons';

	let {
		title,
		icon,
		level = 2,
		small = false,
		children,
		actions
	}: {
		title: string;
		icon?: IconName;
		/** Of the heading. */
		level?: 2 | 3;
		/** For a panel or a lane rather than a page. */
		small?: boolean;
		/** One or two sentences. */
		children?: Snippet;
		actions?: Snippet;
	} = $props();
</script>

<div class={['empty', { small }]}>
	{#if icon}<Icon name={icon} size={small ? 22 : 30} />{/if}
	<svelte:element this={`h${level}`} class="title">{title}</svelte:element>
	{#if children}<div class="text">{@render children()}</div>{/if}
	{#if actions}<div class="actions">{@render actions()}</div>{/if}
</div>

<style>
	.empty {
		display: grid;
		justify-items: center;
		gap: 10px;
		max-width: 520px;
		margin: auto;
		padding: 48px 24px;
		text-align: center;
		color: var(--muted);
	}
	.small {
		gap: 6px;
		max-width: 380px;
		padding: 20px 16px;
	}
	.empty > :global(svg) {
		margin-bottom: 6px;
	}
	.title {
		font-family: var(--display);
		font-size: 1.3rem;
		font-weight: 650;
		letter-spacing: -0.02em;
		color: var(--text);
		text-wrap: balance;
	}
	.small .title {
		font-family: var(--sans);
		font-size: 0.94rem;
		letter-spacing: 0;
	}
	.text {
		font-size: 0.94rem;
		line-height: 1.6;
		text-wrap: pretty;
	}
	.small .text {
		font-size: 0.84rem;
	}
	.actions {
		display: flex;
		flex-wrap: wrap;
		justify-content: center;
		gap: 10px;
		margin-top: 12px;
	}
	.small .actions {
		margin-top: 6px;
	}
</style>
