<!--
	All songs: to open one, and to delete what isn't needed any more.
-->
<script lang="ts">
	import { formatBytes } from '../../../ui/format';
	import { formatDate } from '../../../i18n/i18n.svelte';
	import { commonTexts } from '../../i18n/common';
	import { shellTexts } from '../../i18n/shell';
	import { studio } from '../../state/studio.svelte';
	import { errorText } from '../../state/texts';
	import { storageInfo } from '../../store/storage-info';
	import Dialog from '../kit/Dialog.svelte';
	import IconButton from '../kit/IconButton.svelte';
	import { frame } from './frame.svelte';
	import { deleteSong } from '../shared/delete-song';
	import { songName } from '../shared/names';
	import { chooseSongFile } from './song-file';

	const { t } = shellTexts;
	const { library } = studio;

	let room = $state<number | null>(null);

	async function measure() {
		const info = await storageInfo().catch(() => null);
		room = info && info.studio.sounds + info.studio.latents + info.studio.fitted;
	}

	$effect(() => {
		if (!frame.songs) return;
		void library.refresh();
		void measure();
	});

	async function remove(p: { id: string; name: string }) {
		if (await deleteSong(p)) void measure();
	}

	async function open(id: string) {
		if (id === library.openId || (await library.open(id))) frame.songs = false;
	}

	async function add(make: () => Promise<boolean>) {
		if (await make()) frame.songs = false;
	}

	const day = (time: number) =>
		formatDate(time, {
			day: 'numeric',
			month: 'short',
			year: 'numeric',
			hour: '2-digit',
			minute: '2-digit'
		});
</script>

<!-- what went wrong was said here: no message about it afterwards -->
<Dialog
	bind:open={frame.songs}
	title={t('songs.title')}
	size="m"
	onclose={() => (library.problem = null)}
>
	{#if library.problem}
		<p class="problem" role="alert">{errorText(library.problem)}</p>
	{/if}
	<ul>
		{#each library.list ?? [] as p (p.id)}
			{@const name = songName(p.id === library.openId ? studio.project : p)}
			<li class={{ here: p.id === library.openId }}>
				<button
					type="button"
					class="open"
					aria-label={t('songs.open', { name })}
					aria-current={p.id === library.openId}
					onclick={() => open(p.id)}
				>
					<span class="name">{name}</span>
					<span class="line">
						{#if p.id === library.openId}<b>{t('songs.isOpen')}</b>{/if}
						<span>
							{t('song.line', {
								date: day(p.modifiedAt),
								bars: commonTexts.t('bars', { count: p.bars })
							})}
						</span>
					</span>
				</button>
				<span class="size">{p.bytes ? formatBytes(p.bytes) : ''}</span>
				<IconButton
					icon="copy"
					label={t('songs.duplicate', { name })}
					onclick={() => void library.duplicate(p.id)}
				/>
				<IconButton
					icon="trash"
					label={t('songs.delete', { name })}
					onclick={() => void remove(p.id === library.openId ? studio.project : p)}
				/>
			</li>
		{:else}
			<li class="none">{t('songs.none')}</li>
		{/each}
	</ul>
	{#if room}<p class="room">{t('songs.room', { size: formatBytes(room) })}</p>{/if}
	{#snippet actions()}
		<button type="button" class="ghost" onclick={() => add(() => library.createStarter())}>
			{t('song.example')}
		</button>
		<button
			type="button"
			onclick={() => {
				frame.songs = false;
				chooseSongFile();
			}}
		>
			{t('song.openFile')}
		</button>
		<button type="button" onclick={() => add(() => library.create())}>{t('song.new')}</button>
	{/snippet}
</Dialog>

<style>
	ul {
		margin: 0 -10px;
		padding: 0;
		list-style: none;
	}
	li {
		display: flex;
		align-items: center;
		gap: 4px;
		min-height: 54px;
		padding: 4px 6px 4px 0;
		border-top: 1px solid var(--line);
	}
	li:first-child {
		border-top: 0;
	}
	.open {
		flex: 1;
		display: grid;
		min-width: 0;
		padding: 6px 10px;
		border-color: transparent;
		background: none;
		box-shadow: none;
		text-align: left;
	}
	.open:hover:not(:disabled) {
		border-color: transparent;
		background: var(--panel-2);
	}
	.name {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.line {
		display: flex;
		gap: 8px;
		font-size: 0.78rem;
		font-weight: 400;
		color: var(--faint);
	}
	.line b {
		font-weight: 550;
		color: var(--signal);
	}
	.size {
		flex: none;
		padding: 0 6px;
		font-family: var(--mono);
		font-size: 0.76rem;
		color: var(--muted);
	}
	.none {
		padding-left: 10px;
		color: var(--muted);
	}
	.room {
		margin-top: 14px;
		font-size: 0.8rem;
		color: var(--faint);
	}
	.problem {
		margin-bottom: 12px;
		color: var(--err);
	}
</style>
