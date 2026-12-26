<!-- The question of ask.svelte.ts, before something goes for good. Once on the page. -->
<script lang="ts">
	import { commonTexts } from '../../i18n/common';
	import Dialog from '../kit/Dialog.svelte';
	import { asking } from './ask.svelte';

	const { t } = commonTexts;
	const { title, text, yes, no } = $derived(asking.question);
</script>

<Dialog
	{title}
	size="s"
	bind:open={
		() => asking.open,
		(open) => {
			if (!open) asking.reply(false);
		}
	}
>
	<p>{text}</p>
	{#snippet actions()}
		<!-- svelte-ignore a11y_autofocus (the safe answer has the focus) -->
		<button type="button" autofocus onclick={() => asking.reply(false)}>
			{no ?? t('cancel')}
		</button>
		<button type="button" class="delete" onclick={() => asking.reply(true)}>{yes}</button>
	{/snippet}
</Dialog>

<style>
	p {
		overflow-wrap: anywhere;
	}
	.delete,
	.delete:hover:not(:disabled) {
		border-color: rgba(255, 111, 111, 0.45);
		color: var(--err);
	}
	.delete:hover:not(:disabled) {
		border-color: var(--err);
	}
</style>
