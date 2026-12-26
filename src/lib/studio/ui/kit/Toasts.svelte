<!--
	Where the messages of toast-list.svelte.ts appear: once in the studio's frame. Said aloud as they come,
	errors at once. They wait while the pointer or the focus is on them.
-->
<script lang="ts">
	import { kitTexts } from '../../i18n/kit';
	import Icon from './Icon.svelte';
	import IconButton from './IconButton.svelte';
	import { toasts, words, type Toast, type ToastList } from './toast-list.svelte';

	let {
		list = toasts,
		news = true
	}: {
		list?: ToastList;
		/** false: it is told in another place (shell/NewsLine.svelte). */
		news?: boolean;
	} = $props();

	const { t } = kitTexts;
	const SIGN = { news: 'check', warning: 'warning', error: 'error' } as const;
	const urgent = $derived(list.items.filter((x) => x.tone === 'error'));
	const calm = $derived(
		list.items.filter((x) => x.tone === 'warning' || (news && x.tone === 'news'))
	);

	function act(x: Toast) {
		list.dismiss(x.id);
		x.action?.run();
	}
</script>

{#snippet card(x: Toast)}
	<div class="toast {x.tone}">
		<Icon name={SIGN[x.tone]} size={18} />
		<p>{words(x.text)}</p>
		{#if x.action}
			<button type="button" class="do" onclick={() => act(x)}>{words(x.action.label)}</button>
		{/if}
		<IconButton icon="close" size="s" label={t('dismiss')} onclick={() => list.dismiss(x.id)} />
	</div>
{/snippet}

<section
	aria-label={t('notifications')}
	onpointerenter={() => list.pause()}
	onpointerleave={() => list.resume()}
	onfocusin={() => list.pause()}
	onfocusout={() => list.resume()}
>
	<div role="alert">
		{#each urgent as x (x.id)}{@render card(x)}{/each}
	</div>
	<div role="status">
		{#each calm as x (x.id)}{@render card(x)}{/each}
	</div>
</section>

<style>
	section {
		position: fixed;
		right: 16px;
		/* the frame may lift them over a bar of its own */
		bottom: var(--toasts-bottom, 16px);
		z-index: 60;
		display: grid;
		justify-items: end;
		width: min(400px, calc(100vw - 32px));
		pointer-events: none;
	}
	section > div {
		display: grid;
		justify-items: end;
		width: 100%;
	}
	.toast {
		display: flex;
		align-items: flex-start;
		gap: 10px;
		margin-top: 8px;
		padding: 10px 10px 10px 14px;
		border: 1px solid var(--line-2);
		border-radius: var(--desk-radius);
		background: var(--panel-2);
		box-shadow: var(--shadow-float);
		font-size: 0.86rem;
		line-height: 1.45;
		pointer-events: auto;
		animation: toast-in 0.2s var(--ease-out);
	}
	@keyframes toast-in {
		from {
			opacity: 0;
			transform: translateY(6px);
		}
	}
	.toast > :global(svg) {
		margin-top: 3px;
		color: var(--muted);
	}
	.warning > :global(svg) {
		color: var(--warn);
	}
	.error > :global(svg) {
		color: var(--err);
	}
	.warning {
		border-color: rgba(255, 203, 92, 0.38);
	}
	.error {
		border-color: rgba(255, 111, 111, 0.45);
	}
	p {
		flex: 1;
		padding: 2px 0;
		overflow-wrap: anywhere;
	}
	.do {
		padding: 3px 9px;
		border-color: transparent;
		background: none;
		box-shadow: none;
		font-size: 0.84rem;
		color: var(--signal);
		white-space: nowrap;
	}
	.do:hover:not(:disabled) {
		border-color: transparent;
		background: var(--panel-3);
	}
</style>
