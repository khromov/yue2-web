<!-- One more track: played by the studio, sung or played by the person, or from a file. -->
<script lang="ts">
	import { commonTexts } from '../../i18n/common';
	import { stemsTexts } from '../../i18n/stems';
	import type { StemKind } from '../../model';
	import { studio } from '../../state/studio.svelte';
	import Icon from '../kit/Icon.svelte';
	import Menu from '../kit/Menu.svelte';
	import type { MenuEntry } from '../kit/menu';
	import { stemIcon } from '../kit/stems';
	import { ACCEPT, type FileKind } from '../shared/files';
	import { stemsView } from './stems-view.svelte';

	let {
		quiet = false,
		onfiles
	}: {
		/** In the corner of the lanes: no face of its own. */
		quiet?: boolean;
		onfiles: (files: File[]) => void;
	} = $props();

	const { t } = stemsTexts;
	const { t: c } = commonTexts;
	/** What the model can be asked for by itself. */
	const PLAYED: StemKind[] = [
		'vocals',
		'drums',
		'bass',
		'guitar',
		'piano',
		'keys',
		'strings',
		'lead'
	];

	let field: HTMLInputElement;
	let accept = $state('');

	function add(kind: StemKind) {
		const id = studio.edits.addTrack(kind);
		if (!id) return;
		studio.view.selectClip(null);
		studio.view.selectTrack(id);
		stemsView.scope = 'stem';
		if (kind === 'recording') studio.view.setTab('record');
	}

	function pick(kind: FileKind) {
		accept = ACCEPT[kind];
		// the field has it by the time it opens
		field.accept = accept;
		field.click();
	}

	const entries: MenuEntry[] = $derived([
		{ heading: t('add.played') },
		...PLAYED.map((kind) => ({
			label: c(`stem.${kind}`),
			icon: stemIcon(kind),
			stem: kind,
			onselect: () => add(kind)
		})),
		{ heading: t('add.own') },
		{
			label: t('add.record'),
			icon: 'microphone',
			stem: 'recording',
			onselect: () => add('recording')
		},
		{ label: t('add.sound'), icon: 'file', onselect: () => pick('sound') },
		{ label: t('add.midi'), icon: 'midi', onselect: () => pick('midi') }
	]);
</script>

<Menu label={t('add.track')} {entries}>
	{#snippet trigger(props)}
		<button
			{...props}
			type="button"
			class={['small', { quiet }]}
			disabled={!studio.canEdit || studio.intake.reading}
		>
			<Icon name="plus" size={15} />
			{studio.intake.reading ? t('add.reading') : t('add.track')}
		</button>
	{/snippet}
</Menu>
<input
	bind:this={field}
	type="file"
	hidden
	multiple
	{accept}
	aria-hidden="true"
	tabindex="-1"
	onchange={() => {
		onfiles([...(field.files ?? [])]);
		// the same file again is a change too
		field.value = '';
	}}
/>

<style>
	button {
		display: inline-flex;
		align-items: center;
		gap: 7px;
		white-space: nowrap;
	}
	.quiet {
		border-color: transparent;
		background: none;
		box-shadow: none;
	}
	.quiet:hover:not(:disabled) {
		border-color: transparent;
		background: var(--panel-3);
	}
</style>
