<!--
	What happened, told where nothing is worked on: in the bar of the tabs, beside them. One at a time, and
	gone by itself. What needs an answer comes up in the middle of the page (kit/Toasts.svelte).
-->
<script lang="ts">
	import { kitTexts } from '../../i18n/kit';
	import Icon from '../kit/Icon.svelte';
	import IconButton from '../kit/IconButton.svelte';
	import { toasts, words, type Toast } from '../kit/toast-list.svelte';

	const { t } = kitTexts;
	const news = $derived(toasts.items.filter((x) => x.tone === 'news'));

	function act(x: Toast) {
		toasts.dismiss(x.id);
		x.action?.run();
	}
</script>

<!-- it waits while the pointer or the focus is on it -->
<div
	class="line"
	role="status"
	onpointerenter={() => toasts.pause()}
	onpointerleave={() => toasts.resume()}
	onfocusin={() => toasts.pause()}
	onfocusout={() => toasts.resume()}
>
	{#each news as x (x.id)}
		<div class="news">
			<Icon name="check" size={16} />
			<div class="body">
				<p>{words(x.text)}</p>
				{#if x.action}
					<button type="button" onclick={() => act(x)}>{words(x.action.label)}</button>
				{/if}
			</div>
			<IconButton icon="close" size="s" label={t('dismiss')} onclick={() => toasts.dismiss(x.id)} />
		</div>
	{/each}
</div>

<style>
	/* longer than there is room beside the tabs, it grows upwards */
	.line {
		position: absolute;
		inset: auto 10px 0 44px;
		z-index: 20;
	}
	.news {
		display: flex;
		align-items: center;
		gap: 9px;
		min-height: 53px;
		/* so that a text over its key is no higher than the tabs */
		padding: 4px 0;
		background: var(--bg-2);
		box-shadow: 0 -1px var(--line);
		font-size: 0.8rem;
		line-height: 1.4;
		animation: news-in 0.2s var(--ease-out);
	}
	@keyframes news-in {
		from {
			opacity: 0;
		}
	}
	.news > :global(svg) {
		color: var(--muted);
	}
	/* a long text and its key stand one over the other */
	.body {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0 9px;
		min-width: 0;
	}
	p {
		max-width: 100%;
		overflow-wrap: anywhere;
		text-wrap: pretty;
	}
	button {
		flex: none;
		margin-left: -9px;
		padding: 4px 9px;
		border-color: transparent;
		background: none;
		box-shadow: none;
		font-size: 0.8rem;
		color: var(--signal);
		white-space: nowrap;
	}
	button:hover:not(:disabled) {
		border-color: transparent;
		background: var(--panel-3);
	}
</style>
