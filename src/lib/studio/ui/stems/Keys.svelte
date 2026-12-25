<!-- What dragging does with a key held: nothing on the screen would tell. -->
<script lang="ts">
	import { stemsTexts } from '../../i18n/stems';
	import IconButton from '../kit/IconButton.svelte';
	import { platform } from '../kit/platform.svelte';
	import Popover from '../kit/Popover.svelte';

	const { t } = stemsTexts;
	$effect(platform.look);
	const held = $derived([
		{ key: platform.mac ? '⇧' : 'Shift', does: t('hand.shift') },
		{ key: platform.mac ? '⌘' : 'Ctrl', does: t('hand.mod') },
		{ key: platform.mac ? '⌥' : 'Alt', does: t('hand.alt') }
	]);
</script>

<Popover label={t('hand.title')} side="top" align="start">
	{#snippet trigger(props)}
		<IconButton {...props} size="s" icon="info" label={t('hand.title')} />
	{/snippet}
	<div class="hand">
		<p>{t('hand.drag')} {t('hand.bars')}</p>
		<dl>
			{#each held as { key, does } (key)}
				<dt><kbd>{key}</kbd></dt>
				<dd>{does}</dd>
			{/each}
		</dl>
		<p>{t('hand.keys')}</p>
	</div>
</Popover>

<style>
	.hand {
		display: grid;
		gap: 12px;
		width: 280px;
		font-size: 0.82rem;
		line-height: 1.5;
		color: var(--muted);
	}
	dl {
		display: grid;
		grid-template-columns: 48px 1fr;
		gap: 6px 10px;
		margin: 0;
		color: var(--text);
	}
	dd {
		margin: 0;
	}
	kbd {
		display: inline-block;
		min-width: 24px;
		padding: 0 6px;
		border: 1px solid var(--line-2);
		border-bottom-width: 2px;
		border-radius: 5px;
		background: var(--bg-2);
		font-family: var(--sans);
		font-size: 0.72rem;
		text-align: center;
	}
</style>
