<!-- What the studio keeps in this browser, how much that is, and how to get rid of it or take it along. -->
<script lang="ts">
	import { onMount, untrack } from 'svelte';
	import { resolve } from '$app/paths';
	import { formatDate } from '../../../i18n/i18n.svelte';
	import Rich from '../../../i18n/Rich.svelte';
	import { configureEngine } from '../../../ui/engine-client';
	import { formatBytes } from '../../../ui/format';
	import { getModelBaseOverride, setModelBaseOverride } from '../../../yue2/models';
	import { saveFile } from '../../audio/export';
	import { commonTexts } from '../../i18n/common';
	import { settingsTexts } from '../../i18n/settings';
	import { packAllSongs } from '../../store/all-songs';
	import type { ProjectSummary } from '../../state/library.svelte';
	import { studio } from '../../state/studio.svelte';
	import { stateTexts } from '../../state/texts';
	import { freeFitted } from '../../store/assets';
	import Icon from '../kit/Icon.svelte';
	import IconButton from '../kit/IconButton.svelte';
	import ProgressBar from '../kit/ProgressBar.svelte';
	import { toasts } from '../kit/toast-list.svelte';
	import { asking } from '../shared/ask.svelte';
	import { deleteSong } from '../shared/delete-song';
	import { songName } from '../shared/names';
	import { getFinder } from './finder.svelte';
	import Group from './Group.svelte';
	import { Room } from './room.svelte';
	import Row from './Row.svelte';
	import type { Shelf } from './shelf.svelte';

	let { shelf }: { shelf: Shelf } = $props();

	const { t, rich } = settingsTexts;
	const { library, setup } = studio;
	const finder = getFinder();
	const room = new Room();

	const songs = $derived(library.list ?? []);
	const files = $derived(shelf.files ?? []);
	const old = $derived(files.filter((f) => f.old));

	const parts = $derived(
		(
			[
				['sounds', room.songs],
				['models', shelf.bytes],
				['stretched', room.stretched],
				['quick', room.quick.bytes]
			] as const
		).filter(([, bytes]) => bytes > 0)
	);
	const total = $derived(parts.reduce((sum, [, bytes]) => sum + bytes, 0));

	// again after every job: it made sounds, or was the first to need the models
	$effect(() => {
		void studio.queue.ended;
		untrack(() => {
			void room.look();
			void shelf.look();
		});
	});
	onMount(() => void library.refresh());

	// -------------------------------------------------------------------------------- songs

	let packing = $state<number | null>(null);
	async function saveAll() {
		packing = 0;
		try {
			// the open one as it is on the page
			await studio.save();
			const { blob, songs, damaged } = await packAllSongs({
				untitled: stateTexts.t('untitled'),
				onProgress: (done) => (packing = done)
			});
			saveFile(blob, `yue2-${new Date().toISOString().slice(0, 10)}.zip`);
			const names = damaged.map((name) => name || stateTexts.t('untitled')).join(', ');
			toasts.show(
				damaged.length
					? { tone: 'warning', text: () => t('storage.savedDamaged', { count: songs, names }) }
					: { text: () => t('storage.saved', { count: songs }) }
			);
		} catch {
			toasts.show({ tone: 'error', text: () => t('storage.saveFailed') });
		} finally {
			packing = null;
		}
	}

	async function removeSong(p: ProjectSummary) {
		if (await deleteSong(p)) await room.look();
	}

	const loose = $derived.by(() => {
		const ids = new Set(studio.looseSongs.map((s) => s.assetId));
		return studio.project.assets.reduce((sum, a) => sum + (ids.has(a.id) ? a.bytes : 0), 0);
	});
	function removeLoose() {
		for (const song of studio.looseSongs) studio.edits.removeSong(song.id);
		studio.edits.end();
	}

	// -------------------------------------------------------------------------------- files

	async function removeFiles(names: string[], bytes: number, all: boolean) {
		const yes =
			!all ||
			(await asking.ask({
				title: t('storage.deleteAllTitle'),
				text: t('storage.deleteAllText', { size: formatBytes(bytes) }),
				yes: t('storage.deleteAll')
			}));
		if (yes && !(await shelf.remove(names)))
			toasts.show({ tone: 'error', text: () => t('files.deleteFailed') });
	}

	const tell = (bytes: number) =>
		toasts.show({
			text: () => (bytes ? t('storage.freed', { size: formatBytes(bytes) }) : t('storage.nothing')),
			key: 'freed'
		});

	let clearing = $state(false);
	async function clear(what: () => Promise<number>) {
		clearing = true;
		try {
			tell(await what().catch(() => 0));
			await room.look();
		} finally {
			clearing = false;
		}
	}

	// -------------------------------------------------------------------------------- the mirror

	let mirror = $state(getModelBaseOverride());
	let address = $state(getModelBaseOverride() ?? '');
	let badAddress = $state(false);
	function use(base: string) {
		base = base.trim();
		badAddress = base !== '' && !/^https?:\/\/[^/]/i.test(base);
		if (badAddress) return;
		setModelBaseOverride(base || null);
		mirror = getModelBaseOverride();
		address = mirror ?? '';
		configureEngine();
		void setup.lookForDownloads();
	}
</script>

{#snippet size(bytes: number)}<span class="size mono">{formatBytes(bytes)}</span>{/snippet}

<Group id="storage">
	<Row label={t('storage.used')} words="OPFS disk space quota GB" wide>
		<div class="used">
			{#if room.info === null || shelf.files === null}
				<p class="faint">{t('storage.reading')}</p>
			{:else}
				<p class="total">
					<span class="lcd">{formatBytes(total)}</span>
					{#if room.info.quota}
						<span class="faint">{t('storage.room', { quota: formatBytes(room.info.quota) })}</span>
					{/if}
				</p>
				{#if total}
					<div class="parts" aria-hidden="true">
						{#each parts as [part, bytes] (part)}
							<span class={part} style:flex-grow={bytes}></span>
						{/each}
					</div>
					<dl>
						{#each parts as [part, bytes] (part)}
							<div>
								<dt><i class={part} aria-hidden="true"></i>{t(`storage.${part}`)}</dt>
								<dd class="mono">{formatBytes(bytes)}</dd>
							</div>
						{/each}
					</dl>
				{/if}
			{/if}
		</div>
	</Row>

	{#if room.info}
		{@const { persistent } = room.info}
		<Row
			label={t(persistent ? 'storage.kept' : 'storage.notKept')}
			text={t(
				persistent
					? 'storage.keptText'
					: persistent === null
						? 'storage.unknown'
						: 'storage.notKeptText'
			)}
			words="persistent"
		>
			{#snippet more()}
				{#if room.refused}<p class="warn" role="status">{t('storage.askNo')}</p>{/if}
			{/snippet}
			{#if !persistent}
				<button type="button" class="small" onclick={() => room.keep()}>{t('storage.ask')}</button>
			{/if}
		</Row>
	{/if}

	<Row
		label={t('storage.songs')}
		text={t('storage.saveAllText')}
		words="export backup ZIP yue2"
		wide
	>
		{#if packing !== null}
			<ProgressBar
				label={t('storage.saving', { done: packing, count: songs.length })}
				value={songs.length ? packing / songs.length : null}
				text=""
			/>
		{:else}
			<div class="line">
				<button type="button" class="small" disabled={!songs.length} onclick={saveAll}>
					<Icon name="download" size={16} />{t('storage.saveAll')}
				</button>
				<span class="faint">{t('storage.songCount', { count: songs.length })}</span>
			</div>
		{/if}
		{#if songs.length}
			<details open={finder.active}>
				<summary class="disclose">{t('storage.showSongs')}</summary>
				<ul>
					{#each songs as p (p.id)}
						<li>
							<span class="name">{songName(p)}</span>
							<span class="note">
								{#if p.id === library.openId}{t('storage.open')} ·{/if}
								{formatDate(p.modifiedAt, { dateStyle: 'medium' })}
							</span>
							{@render size(p.bytes)}
							<IconButton
								icon="trash"
								size="s"
								label={t('storage.deleteSong', { name: songName(p) })}
								disabled={library.opening}
								onclick={() => removeSong(p)}
							/>
						</li>
					{/each}
				</ul>
				<p class="hint">{t('storage.songsText')}</p>
			</details>
		{/if}
	</Row>

	{#if studio.looseSongs.length}
		<Row label={t('storage.loose')} text={t('storage.looseText')}>
			{@render size(loose)}
			<button type="button" class="small" disabled={!studio.canEdit} onclick={removeLoose}>
				{commonTexts.t('delete')}
			</button>
		</Row>
	{/if}

	<Row
		label={t('storage.files')}
		text={files.length ? t('storage.filesText') : t('storage.noFiles')}
		words="GGUF ONNX cache download"
		wide
	>
		{#if files.length}
			<div class="line">
				<button
					type="button"
					class="danger small"
					disabled={shelf.locked}
					onclick={() =>
						removeFiles(
							files.map((f) => f.name),
							shelf.bytes,
							true
						)}
				>
					{t('storage.deleteAll')}
				</button>
				{#if old.length}
					<button
						type="button"
						class="small"
						disabled={shelf.locked}
						onclick={() =>
							removeFiles(
								old.map((f) => f.name),
								0,
								false
							)}
					>
						{t('storage.deleteOld')}
					</button>
				{/if}
				<span class="faint">
					{shelf.locked && !shelf.deleting
						? t('busy')
						: `${t('storage.fileCount', { count: files.length })} · ${formatBytes(shelf.bytes)}`}
				</span>
			</div>
			<details open={finder.active}>
				<summary class="disclose">{t('storage.showFiles')}</summary>
				<ul>
					{#each files as f (f.name)}
						<li>
							<span class="name mono" title={f.title}>{f.title}</span>
							<span class={['note', { warn: f.old || f.partial }]}>
								{f.old ? t('storage.old') : f.partial ? t('storage.partial') : ''}
							</span>
							{@render size(f.size)}
							<IconButton
								icon="trash"
								size="s"
								label={t('files.delete', { name: f.title })}
								why={shelf.locked && t('busy')}
								onclick={() => removeFiles([f.name], f.size, false)}
							/>
						</li>
					{/each}
				</ul>
			</details>
		{/if}
	</Row>

	<Row label={t('storage.stretched')} text={t('storage.stretchedText')}>
		{@render size(room.stretched)}
		<button
			type="button"
			class="small"
			disabled={clearing || !room.stretched}
			onclick={() => clear(() => freeFitted())}
		>
			{t('storage.clear')}
		</button>
	</Row>
	<Row label={t('storage.unused')} text={t('storage.unusedText')} words="sweep">
		{#snippet more()}{#if studio.queue.busy}<p>{t('busy')}</p>{/if}{/snippet}
		<button
			type="button"
			class="small"
			disabled={clearing || studio.queue.busy}
			onclick={() => clear(() => studio.sweep())}
		>
			{t('storage.tidy')}
		</button>
	</Row>
	{#if room.quick.takes}
		<Row label={t('storage.quick')} text={t('storage.quickText', { count: room.quick.takes })}>
			{@render size(room.quick.bytes)}
			<a class="button small" href={resolve('/quick')}>{t('storage.quickOpen')}</a>
		</Row>
	{/if}

	<Row label={t('storage.mirror')} words="models= localhost mirror Hugging Face" wide>
		<div class="mirror">
			<p class="text">
				<Rich parts={rich('storage.mirrorText', { layout: '<repo>/<path>' })} />
			</p>
			<form
				novalidate
				onsubmit={(e) => {
					e.preventDefault();
					use(address);
				}}
			>
				<input
					type="url"
					autocomplete="off"
					placeholder="http://localhost:8090"
					aria-label={t('storage.mirrorAddress')}
					aria-invalid={badAddress}
					bind:value={address}
				/>
				<button type="submit" class="small">{t('storage.mirrorUse')}</button>
				{#if mirror}
					<button type="button" class="ghost small" onclick={() => use('')}>
						{t('storage.mirrorStop')}
					</button>
				{/if}
			</form>
			{#if badAddress}
				<p class="warn" role="alert">{t('storage.mirrorBad')}</p>
			{:else if mirror}
				<p class="warn">{t('storage.mirrorOn', { url: mirror })}</p>
			{/if}
		</div>
	</Row>
</Group>

<style>
	.used {
		display: grid;
		gap: 14px;
	}
	.total {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		gap: 4px 14px;
		font-size: 0.82rem;
	}
	.lcd {
		font-size: 2rem;
		line-height: 1;
	}
	/* greys, as no part of it is an instrument: from light to dark, and the figures are beneath */
	.parts {
		display: flex;
		gap: 2px;
		height: 10px;
		border-radius: 3px;
		overflow: hidden;
	}
	.parts span {
		min-width: 3px;
		flex: 1 1 0;
	}
	.sounds {
		background: var(--text);
	}
	.models {
		background: #83828d;
	}
	.stretched {
		background: repeating-linear-gradient(135deg, #83828d 0 2px, #2a2a31 2px 5px);
	}
	.quick {
		background: #5d5c67;
	}
	dl {
		display: flex;
		flex-wrap: wrap;
		gap: 6px 28px;
		margin: 0;
		font-size: 0.8rem;
	}
	dl div {
		display: flex;
		align-items: center;
		gap: 10px;
	}
	dt {
		display: inline-flex;
		align-items: center;
		gap: 8px;
		color: var(--muted);
	}
	dt i {
		width: 10px;
		height: 10px;
		border-radius: 2px;
	}
	dd {
		margin: 0;
	}
	.line {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 10px;
		font-size: 0.82rem;
	}
	.line button {
		display: inline-flex;
		align-items: center;
		gap: 7px;
	}
	.line .faint {
		margin-left: 4px;
	}
	details {
		margin-top: 14px;
	}
	summary {
		min-height: 24px;
		font-size: 0.82rem;
		color: var(--muted);
	}
	summary:hover {
		color: var(--text);
	}
	ul {
		margin: 10px 0 0;
		padding: 0;
		border: 1px solid var(--line);
		border-radius: 10px;
		background: var(--bg-2);
		list-style: none;
	}
	li {
		display: grid;
		grid-template-columns: minmax(0, 1fr) auto 84px 24px;
		align-items: center;
		gap: 14px;
		padding: 7px 8px 7px 14px;
		font-size: 0.82rem;
	}
	li + li {
		border-top: 1px solid var(--line);
	}
	.name {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.name.mono {
		font-size: 0.78rem;
	}
	.note {
		font-size: 0.76rem;
		color: var(--faint);
	}
	.size {
		font-size: 0.8rem;
		text-align: right;
		white-space: nowrap;
	}
	.mirror {
		display: grid;
		gap: 10px;
		font-size: 0.82rem;
		line-height: 1.5;
		color: var(--muted);
	}
	.mirror .text {
		max-width: 78ch;
	}
	form {
		display: flex;
		gap: 8px;
	}
	form input {
		max-width: 340px;
		padding: 5px 11px;
		font-family: var(--mono);
		font-size: 0.82rem;
	}
	.warn,
	.note.warn {
		color: var(--warn);
	}
	@container settings (max-width: 620px) {
		li {
			grid-template-columns: minmax(0, 1fr) auto 24px;
		}
		.note {
			grid-column: 1 / -1;
			grid-row: 2;
		}
		.note:empty {
			display: none;
		}
	}
</style>
