<!-- A recording that could not be stored: only this page has it, until one of these keys is pressed. -->
<script lang="ts">
	import { cleanName, saveFile } from '../../audio/export';
	import { shellTexts } from '../../i18n/shell';
	import type { StudioError } from '../../state/errors';
	import { studio } from '../../state/studio.svelte';
	import { errorText, wayText } from '../../state/texts';
	import { asking } from '../shared/ask.svelte';
	import { songName } from '../shared/names';
	import { takeWay } from './frame.svelte';
	import Notice from './Notice.svelte';

	let { problem }: { problem: StudioError } = $props();

	const { t } = shellTexts;
	const { intake } = studio;

	/** It is on the person's disk too: nothing to ask about when it goes. */
	let saved = $state(false);

	function save() {
		const file = intake.asFile();
		if (!file) return;
		saveFile(
			file,
			`${cleanName(t('notice.unstoredName', { name: songName(studio.project) }))}.wav`
		);
		saved = true;
	}

	async function drop() {
		const sure =
			saved ||
			(await asking.ask({
				title: t('notice.unstoredAsk'),
				text: t('notice.unstoredAskText'),
				yes: t('notice.unstoredDrop')
			}));
		if (sure) void intake.discard();
	}
</script>

<Notice tone="error" icon="error" text={t('notice.unstored', { why: errorText(problem) })}>
	{#snippet actions()}
		{#each problem.ways as way (way)}
			<button
				type="button"
				disabled={intake.trying}
				onclick={() => takeWay(way, () => intake.stop(), problem.code)}
			>
				{wayText(way)}
			</button>
		{/each}
		<button type="button" onclick={save}>{t('notice.unstoredFile')}</button>
		<button type="button" disabled={intake.trying} onclick={drop}>
			{t('notice.unstoredDrop')}
		</button>
	{/snippet}
</Notice>
