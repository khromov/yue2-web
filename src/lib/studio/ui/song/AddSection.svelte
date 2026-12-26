<!-- The end of the sheet: another section, with chords that suit it already on it. -->
<script lang="ts">
	import { songTexts } from '../../i18n/song';
	import { commonTexts } from '../../i18n/common';
	import { SECTION_KINDS, type SectionKind } from '../../model';
	import { addSection } from '../../make/sections';
	import { studio } from '../../state/studio.svelte';
	import Dialog from '../kit/Dialog.svelte';
	import Icon from '../kit/Icon.svelte';
	import Menu from '../kit/Menu.svelte';
	import Forms from './Forms.svelte';
	import { isBlank, sectionFor } from './forms';

	const { t } = songTexts;
	const { t: c } = commonTexts;
	const FIRST = ['verse', 'chorus', 'bridge'] as const satisfies readonly SectionKind[];
	let forms = $state(false);

	function add(kind: SectionKind) {
		const { sections } = studio.project;
		const section = sectionFor(studio.project, kind);
		// an outro stays the end
		const at = sections.length - Number(kind !== 'outro' && sections.at(-1)?.kind === 'outro');
		if (studio.edit('section.add', (p) => addSection(p, section, at)))
			studio.view.selectSection(section.id);
	}
</script>

{#if studio.canEdit}
	<div class="add">
		<span id="add-section">{t('add.title')}</span>
		<div class="kinds" role="group" aria-labelledby="add-section">
			{#each FIRST as kind (kind)}
				<button type="button" onclick={() => add(kind)}>
					<Icon name="plus" size={15} />{c(`section.${kind}`)}
				</button>
			{/each}
			<Menu
				label={t('add.other')}
				entries={SECTION_KINDS.filter((k) => !FIRST.some((f) => f === k)).map((kind) => ({
					label: c(`section.${kind}`),
					onselect: () => add(kind)
				}))}
			>
				{#snippet trigger(props)}
					<button type="button" {...props}>{t('add.other')}<Icon name="down" size={14} /></button>
				{/snippet}
			</Menu>
		</div>
		{#if !isBlank(studio.project)}
			<button type="button" class="ghost" onclick={() => (forms = true)}>{t('form.again')}</button>
		{/if}
	</div>
	<Dialog title={t('form.title')} bind:open={forms} size="l">
		<p class="note">{t('form.replaces')}</p>
		<Forms ondone={() => (forms = false)} />
	</Dialog>
{/if}

<style>
	.add {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: 8px 12px;
		padding: 4px 4px 20px;
		font-size: 0.84rem;
		color: var(--muted);
	}
	.kinds {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
	}
	.kinds button {
		display: inline-flex;
		align-items: center;
		gap: 7px;
		min-height: var(--control);
		padding: 5px 12px;
		border-radius: var(--key-radius);
		font-size: 0.82rem;
	}
	.kinds :global(svg) {
		color: var(--muted);
	}
	.ghost {
		margin-left: auto;
		font-size: 0.82rem;
	}
	.note {
		margin-bottom: 14px;
		color: var(--muted);
	}
</style>
