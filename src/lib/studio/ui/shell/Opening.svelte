<!-- Over the page while another song is opened or a file is read, once that takes long enough to notice. -->
<script lang="ts">
	import { commonTexts } from '../../i18n/common';
	import { shellTexts } from '../../i18n/shell';
	import { studio } from '../../state/studio.svelte';
	import ProgressBar from '../kit/ProgressBar.svelte';
	import { stopReading } from './song-file';

	const { t } = shellTexts;
	const { library } = studio;

	const file = $derived(library.reading !== null);
	const noticed = () => new Promise<void>((done) => setTimeout(done, 350));
</script>

{#if library.opening}
	{#await noticed() then}
		<div class="veil">
			<div class="card" role="status">
				<ProgressBar
					label={t(file ? 'opening.file' : 'opening')}
					value={file ? library.reading : null}
					text={file ? t('job.percent', { percent: Math.floor((library.reading ?? 0) * 100) }) : ''}
				/>
				{#if file}
					<button type="button" class="small" onclick={stopReading}>
						{commonTexts.t('cancel')}
					</button>
				{/if}
			</div>
		</div>
	{/await}
{/if}

<style>
	.veil {
		position: absolute;
		inset: 0;
		z-index: 40;
		display: grid;
		place-items: center;
		background: rgba(9, 9, 11, 0.72);
	}
	.card {
		display: grid;
		gap: 16px;
		justify-items: end;
		width: 340px;
		padding: 20px 22px;
		border: 1px solid var(--line-2);
		border-radius: var(--desk-radius);
		background: var(--panel);
		box-shadow: var(--shadow-float);
	}
	.card > :global(.progress) {
		width: 100%;
	}
</style>
