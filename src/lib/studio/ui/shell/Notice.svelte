<!-- One line across the page about the whole song or the whole studio, with what can be done. -->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import { kitTexts } from '../../i18n/kit';
	import Icon from '../kit/Icon.svelte';
	import IconButton from '../kit/IconButton.svelte';
	import type { IconName } from '../kit/icons';

	let {
		tone = 'info',
		icon,
		text,
		actions,
		onclose
	}: {
		tone?: 'info' | 'warning' | 'error';
		icon: IconName;
		text: string;
		actions?: Snippet;
		/** It can be put away. */
		onclose?: () => void;
	} = $props();
</script>

<div class={['notice-line', tone]} role={tone === 'error' ? 'alert' : 'status'}>
	<Icon name={icon} size={17} />
	<p>{text}</p>
	{#if actions || onclose}
		<div class="keys">
			{#if actions}<div class="actions">{@render actions()}</div>{/if}
			{#if onclose}
				<IconButton icon="close" size="s" label={kitTexts.t('dismiss')} onclick={onclose} />
			{/if}
		</div>
	{/if}
</div>

<style>
	.notice-line {
		display: flex;
		align-items: center;
		gap: 10px;
		min-height: 42px;
		padding: 6px 12px 6px 16px;
		border-bottom: 1px solid var(--line);
		background: var(--panel);
		font-size: 0.84rem;
		line-height: 1.45;
	}
	p {
		flex: 1;
		max-width: 130ch;
		text-wrap: pretty;
	}
	.info > :global(svg) {
		color: var(--muted);
	}
	.info p {
		color: var(--muted);
	}
	.warning > :global(svg) {
		color: var(--warn);
	}
	.error > :global(svg) {
		color: var(--err);
	}
	.warning {
		border-bottom-color: rgba(255, 203, 92, 0.32);
	}
	.error {
		border-bottom-color: rgba(255, 111, 111, 0.4);
	}
	.keys,
	.actions {
		display: flex;
		align-items: center;
		gap: 8px;
		flex: none;
	}
	.keys {
		margin-left: auto;
	}
	.actions :global(button) {
		padding: 4px 11px;
		font-size: 0.8rem;
		white-space: nowrap;
	}
</style>
