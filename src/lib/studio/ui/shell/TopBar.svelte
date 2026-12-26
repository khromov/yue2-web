<!-- The bar at the top: which song, playing it, and what is being made. -->
<script lang="ts">
	import LanguageSwitch from '../../../ui/LanguageSwitch.svelte';
	import { commonTexts } from '../../i18n/common';
	import { shellTexts } from '../../i18n/shell';
	import { studio } from '../../state/studio.svelte';
	import { labelText } from '../../state/texts';
	import IconButton from '../kit/IconButton.svelte';
	import Mark from './Mark.svelte';
	import { undoStep } from './news.svelte';
	import QueuePill from './QueuePill.svelte';
	import SongName from './SongName.svelte';
	import Transport from './Transport.svelte';

	const { t } = shellTexts;
	const c = commonTexts.t;
</script>

<header>
	<div class="left">
		<Mark />
		<SongName />
		<div class="history">
			<IconButton
				icon="undo"
				shortcut="mod+z"
				label={studio.undoLabel ? c('undoWhat', { what: labelText(studio.undoLabel) }) : c('undo')}
				why={!studio.undoLabel && t('undoNothing')}
				onclick={undoStep}
			/>
			<IconButton
				icon="redo"
				shortcut="mod+shift+z"
				label={studio.redoLabel ? c('redoWhat', { what: labelText(studio.redoLabel) }) : c('redo')}
				why={!studio.redoLabel && t('redoNothing')}
				onclick={() => studio.redo()}
			/>
		</div>
	</div>
	<Transport />
	<div class="right">
		<QueuePill />
		<div class="language"><LanguageSwitch /></div>
	</div>
</header>

<style>
	header {
		display: grid;
		grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);
		align-items: center;
		gap: 16px;
		height: 58px;
		padding: 0 12px;
		border-bottom: 1px solid var(--line);
		background: var(--bg-2);
	}
	.left,
	.right {
		display: flex;
		align-items: center;
		gap: 10px;
		min-width: 0;
	}
	.right {
		justify-content: flex-end;
	}
	.history {
		display: flex;
		flex: none;
	}
	/* the short name of the language: here it is one thing among many */
	.language :global(.lang .name) {
		display: none;
	}
	.language :global(.lang .short) {
		display: inline;
	}
	@media (max-width: 1240px) {
		header {
			gap: 10px;
		}
		.left,
		.right {
			gap: 6px;
		}
	}
</style>
