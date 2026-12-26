<!--
	Which song this is: its name, to be written over, whether it is stored, and the way to the other
	songs. What is about to be lost is said in the notice under the bar; here is only the state.
-->
<script lang="ts">
	import { formatBytes } from '../../../ui/format';
	import { formatDate } from '../../../i18n/i18n.svelte';
	import { commonTexts } from '../../i18n/common';
	import { shellTexts } from '../../i18n/shell';
	import { studio } from '../../state/studio.svelte';
	import { stateTexts } from '../../state/texts';
	import Icon from '../kit/Icon.svelte';
	import IconButton from '../kit/IconButton.svelte';
	import Menu from '../kit/Menu.svelte';
	import type { MenuEntry } from '../kit/menu';
	import { toasts } from '../kit/toast-list.svelte';
	import { openSongs } from './frame.svelte';
	import { deleteSong } from '../shared/delete-song';
	import { songName } from '../shared/names';
	import { chooseSongFile } from './song-file';

	const { t } = shellTexts;
	const { library } = studio;

	/** Songs in the menu; the rest are in the dialog. */
	const RECENT = 6;

	let menu = $state(false);
	/** The menu stands under the name, however far from its start the key is. */
	let name: HTMLElement | undefined = $state();
	/** The name when the field was entered: Escape brings it back. */
	let before = '';

	const saved = $derived.by(() => {
		if (!studio.canEdit) return { text: t('saved.look'), bad: false };
		switch (studio.saving) {
			case 'failed':
				return { text: t('saved.failed'), bad: true };
			case 'never':
				return { text: t('saved.never'), bad: true };
			case 'saved':
				return { text: t('saved.saved'), bad: false };
			default:
				return { text: t('saved.saving'), bad: false };
		}
	});

	async function saveFile() {
		const file = await library.exportFile();
		if (!file) return;
		const { bytes, missing } = file;
		toasts.show({
			tone: missing.length ? 'warning' : 'news',
			text: () =>
				missing.length ? t('file.missing') : t('file.saved', { size: formatBytes(bytes) })
		});
	}

	function setMenu(open: boolean) {
		menu = open;
		// another tab may have made or deleted some
		if (open) void library.refresh();
	}

	const day = (time: number) =>
		formatDate(time, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

	const entries: MenuEntry[] = $derived([
		{ label: t('song.new'), icon: 'plus', onselect: () => void library.create() },
		{ label: t('song.openFile'), icon: 'folder', onselect: chooseSongFile },
		null,
		{
			label: t('song.saveFile'),
			icon: 'download',
			note: t('song.saveFileNote'),
			onselect: () => void saveFile()
		},
		{
			label: commonTexts.t('duplicate'),
			icon: 'copy',
			onselect: () => void library.duplicate(studio.project.id)
		},
		{ label: t('song.deleteThis'), icon: 'trash', onselect: () => void deleteSong(studio.project) },
		null,
		{ heading: t('song.recent') },
		...(library.list ?? []).slice(0, RECENT).map((p) => ({
			label: songName(p.id === library.openId ? studio.project : p),
			checked: p.id === library.openId,
			note: t('song.line', {
				date: day(p.modifiedAt),
				bars: commonTexts.t('bars', { count: p.bars })
			}),
			onselect: () => void library.open(p.id)
		})),
		{ label: t('song.all'), icon: 'queue', onselect: openSongs }
	]);
</script>

<div class="song">
	<div class="name" bind:this={name}>
		<!-- as wide as its words: the field lies over them -->
		<span class="field">
			<span class="ghost" aria-hidden="true">
				{studio.project.name || stateTexts.t('untitled')}
			</span>
			<input
				type="text"
				autocomplete="off"
				spellcheck="false"
				maxlength="120"
				aria-label={t('song.name')}
				placeholder={stateTexts.t('untitled')}
				title={studio.project.name}
				readonly={!studio.canEdit}
				value={studio.project.name}
				onfocus={() => (before = studio.project.name)}
				oninput={(e) => studio.edits.setName(e.currentTarget.value)}
				onblur={(e) => {
					e.currentTarget.scrollLeft = 0;
					studio.edits.end();
				}}
				onkeydown={(e) => {
					if (e.isComposing) return;
					if (e.key === 'Escape') studio.edits.setName(before);
					if (e.key === 'Enter' || e.key === 'Escape') e.currentTarget.blur();
				}}
			/>
		</span>
		<Menu label={t('song.menu')} {entries} anchor={name} bind:open={() => menu, setMenu}>
			{#snippet trigger(props)}
				<IconButton {...props} icon="down" size="s" label={t('song.menu')} />
			{/snippet}
		</Menu>
	</div>
	<p class={['saved', { bad: saved.bad }]} title={saved.bad ? undefined : t('saved.byItself')}>
		{#if saved.bad}<Icon name="warning" size={13} />{/if}
		{#if !studio.canEdit}<Icon name="lock" size={12} />{/if}
		{saved.text}
	</p>
</div>

<style>
	.song {
		min-width: 0;
		display: grid;
		align-content: center;
		gap: 1px;
	}
	.name {
		display: flex;
		align-items: center;
		gap: 2px;
		min-width: 0;
	}
	.field {
		position: relative;
		display: inline-grid;
		min-width: 0;
		max-width: 260px;
	}
	.ghost,
	input[type='text'] {
		grid-area: 1 / 1;
		padding: 0 6px;
		border: 1px solid transparent;
		font: inherit;
		font-size: 0.94rem;
		font-weight: 600;
		line-height: 24px;
		letter-spacing: -0.005em;
	}
	.ghost {
		overflow: hidden;
		visibility: hidden;
		white-space: pre;
		min-width: 60px;
	}
	input[type='text'] {
		width: 0;
		min-width: 100%;
		height: 26px;
		border-radius: 6px;
		background: transparent;
		box-shadow: none;
		text-overflow: ellipsis;
	}
	input[type='text']:hover:not(:disabled, :read-only) {
		border-color: var(--line-2);
	}
	input[type='text']:focus-visible {
		border-color: var(--signal);
		background: var(--bg);
		text-overflow: clip;
	}
	.saved {
		display: flex;
		align-items: center;
		gap: 5px;
		padding-left: 7px;
		font-size: 0.72rem;
		line-height: 1.3;
		color: var(--faint);
		white-space: nowrap;
	}
	.bad {
		color: var(--warn);
	}
</style>
