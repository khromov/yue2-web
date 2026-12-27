<!--
	A question or a form that has the floor until it is answered. Escape, the cross and a press outside
	close it, unless `locked` (something is under way). The actions stand at the end, the main one last.
-->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import { kitTexts } from '../../i18n/kit';
	import IconButton from './IconButton.svelte';

	let {
		title,
		open = $bindable(false),
		size = 'm',
		locked = false,
		children,
		actions,
		onclose
	}: {
		title: string;
		open?: boolean;
		size?: 's' | 'm' | 'l';
		locked?: boolean;
		children: Snippet;
		actions?: Snippet;
		onclose?: () => void;
	} = $props();

	const { t } = kitTexts;
	const id = $props.id();
	/** The press began outside: text selected from inside to outside doesn't close it. */
	let outside = false;

	/** Opens and closes the browser's own. */
	function modal(dialog: HTMLDialogElement) {
		if (open && !dialog.open) dialog.showModal();
		else if (!open && dialog.open) dialog.close();
	}
</script>

<dialog
	class={size}
	aria-labelledby={id}
	oncancel={(e) => {
		if (locked) e.preventDefault();
	}}
	onclose={() => {
		open = false;
		onclose?.();
	}}
	onpointerdown={(e) => (outside = e.target === e.currentTarget)}
	onclick={(e) => {
		if (outside && e.target === e.currentTarget && !locked) open = false;
	}}
	{@attach modal}
>
	{#if open}
		<div class="sheet">
			<header>
				<h2 {id}>{title}</h2>
				<IconButton
					icon="close"
					label={t('close')}
					disabled={locked}
					onclick={() => (open = false)}
				/>
			</header>
			<div class="body">{@render children()}</div>
			{#if actions}<footer>{@render actions()}</footer>{/if}
		</div>
	{/if}
</dialog>

<style>
	dialog {
		width: min(520px, calc(100vw - 32px));
		max-height: calc(100vh - 48px);
		padding: 0;
		border: 1px solid var(--line-2);
		border-radius: 16px;
		background: var(--panel);
		color: var(--text);
		box-shadow:
			inset 0 1px 0 rgba(255, 255, 255, 0.06),
			var(--shadow-float);
	}
	.s {
		width: min(400px, calc(100vw - 32px));
	}
	.l {
		width: min(820px, calc(100vw - 32px));
	}
	dialog[open] {
		animation: sheet-in 0.2s var(--ease-out);
	}
	@keyframes sheet-in {
		from {
			opacity: 0;
			transform: translateY(8px);
		}
	}
	dialog::backdrop {
		background: rgba(4, 4, 6, 0.72);
	}
	.sheet {
		display: flex;
		flex-direction: column;
		max-height: calc(100vh - 50px);
	}
	header {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 16px;
		padding: 16px 14px 12px 22px;
	}
	.body {
		overflow: auto;
		padding: 2px 22px 22px;
		font-size: 0.9rem;
		line-height: 1.55;
	}
	footer {
		display: flex;
		flex-wrap: wrap;
		justify-content: flex-end;
		gap: 10px;
		padding: 14px 22px;
		border-top: 1px solid var(--line);
	}
</style>
