<script lang="ts">
	import { untrack } from 'svelte';
	import { rich, t } from '../i18n/i18n.svelte';
	import Rich from '../i18n/Rich.svelte';
	import { clearCache, deleteCached, listCached, type CachedEntry } from '../yue2/storage';
	import { app } from './app.svelte';
	import { currentCacheNames } from './first-run';
	import { formatBytes } from './format';

	let { open = $bindable(false) }: { open: boolean } = $props();

	let entries = $state<CachedEntry[]>([]);
	/** What this version reads: a file by another name is an earlier version's, safe to delete. */
	let current = $state.raw<Set<string> | null>(null);
	let estimate = $state<{ usage?: number; quota?: number }>({});
	let persisted = $state<boolean | null>(null);
	/** The mirror's field: the one in use at each opening, then as typed. */
	let base = $derived.by(() => {
		void open;
		return untrack(() => app.modelBase ?? '');
	});
	let busy = $state(false);

	async function refresh() {
		current ??= await currentCacheNames().catch(() => null);
		try {
			entries = (await listCached()).sort((a, b) => b.size - a.size);
		} catch {
			entries = [];
		}
		estimate = (await navigator.storage?.estimate?.().catch(() => undefined)) ?? {};
		persisted = (await navigator.storage?.persisted?.().catch(() => null)) ?? null;
	}

	// Files are read and written while a song is made: no deleting until it is done
	const locked = $derived(busy || app.busy);

	function modal(dialog: HTMLDialogElement) {
		if (open && !dialog.open) {
			dialog.showModal();
			void refresh();
		} else if (!open && dialog.open) {
			dialog.close();
		}
	}

	async function remove(name: string) {
		if (locked) return;
		busy = true;
		try {
			await deleteCached(name).catch(() => {});
			await refresh();
		} finally {
			busy = false;
		}
	}

	async function removeAll() {
		if (!confirm(t('storage.confirmDeleteAll'))) return;
		if (locked) return;
		busy = true;
		try {
			await app.releaseGpu().catch(() => {});
			await clearCache().catch(() => {});
			await refresh();
		} finally {
			busy = false;
		}
	}

	const total = $derived(entries.reduce((a, e) => a + e.size, 0));
</script>

{#snippet size()}<span class="lcd total">{formatBytes(total)}</span>{/snippet}

<dialog {@attach modal} onclose={() => (open = false)} aria-labelledby="storage-title">
	<div class="mod-head head">
		<h2 id="storage-title">{t('storage.title')}</h2>
		<button
			type="button"
			class="ghost close"
			onclick={() => (open = false)}
			aria-label={t('storage.close')}
		>
			<svg class="btn-icon" viewBox="0 0 16 16" aria-hidden="true">
				<path
					d="m4 4 8 8M12 4l-8 8"
					stroke="currentColor"
					stroke-width="1.6"
					stroke-linecap="round"
				/>
			</svg>
		</button>
	</div>
	<p class="muted lead">
		{t('storage.lead')}
		{#if estimate.quota}
			{t('storage.usage', {
				usage: formatBytes(estimate.usage ?? 0),
				quota: formatBytes(estimate.quota)
			})}
		{/if}
		{#if persisted === false}
			<br /><span class="faint">{t('storage.evict')}</span>
		{/if}
	</p>
	{#if estimate.quota}
		<div class="meter" aria-hidden="true">
			<span style:width="{Math.min(100, (100 * (estimate.usage ?? 0)) / estimate.quota)}%"></span>
		</div>
	{/if}

	{#if entries.length}
		<ul class="files">
			{#each entries as e (e.name)}
				<li>
					<span class="mono fname" title={e.name}>{e.name.replace(/^[0-9a-f]{16}-/, '')}</span>
					<span class="size mono">
						{current && !current.has(e.name) ? `${t('storage.old')} · ` : ''}{e.partial
							? `${t('storage.partial')} · `
							: ''}{formatBytes(e.size)}
					</span>
					<button
						type="button"
						class="small ghost danger"
						disabled={locked}
						onclick={() => remove(e.name)}
					>
						{t('storage.delete')}
					</button>
				</li>
			{/each}
		</ul>
		<div class="foot">
			<span class="muted">
				<Rich parts={rich('storage.total', { count: entries.length })} slots={{ size }} />
			</span>
			<button type="button" class="danger small" disabled={locked} onclick={removeAll}>
				{t('storage.deleteAll')}
			</button>
		</div>
	{:else}
		<p class="nothing faint">{t('storage.empty')}</p>
	{/if}

	<!-- a developer's local copy of the model files: Pro mode's (a mirror in use shows a notice on
	     the page in both modes, with the way back to Hugging Face) -->
	{#if app.mode === 'pro'}
		<details class="advanced">
			<summary class="disclose">{t('storage.mirror')}</summary>
			<p class="hint">
				<Rich parts={rich('storage.mirrorHint', { layout: '<repo>/<path>' })} />
			</p>
			<div class="mirror">
				<input
					autocomplete="off"
					type="url"
					placeholder="http://localhost:8090"
					bind:value={base}
				/>
				<button type="button" class="small" onclick={() => app.setModelBase(base.trim() || null)}>
					{t('storage.use')}
				</button>
				{#if app.modelBase}
					<button
						type="button"
						class="small ghost"
						onclick={() => {
							base = '';
							app.setModelBase(null);
						}}
					>
						{t('storage.reset')}
					</button>
				{/if}
			</div>
			{#if app.modelBase}<p class="hint">
					<Rich parts={rich('storage.using', { url: app.modelBase })} />
				</p>{/if}
		</details>
	{/if}
</dialog>

<style>
	dialog {
		width: min(640px, calc(100vw - 28px));
		max-height: calc(100vh - 40px);
		background: linear-gradient(180deg, #17171c, var(--panel));
		color: var(--text);
		border: 1px solid var(--line-2);
		border-radius: var(--radius);
		padding: 22px;
		box-shadow:
			inset 0 1px 0 rgba(255, 255, 255, 0.06),
			0 40px 120px rgba(0, 0, 0, 0.8);
	}
	dialog[open] {
		animation: pop 0.25s var(--ease-out);
	}
	@keyframes pop {
		from {
			opacity: 0;
			transform: translateY(8px) scale(0.98);
		}
	}
	dialog::backdrop {
		background: rgba(4, 4, 6, 0.7);
		backdrop-filter: blur(6px);
	}
	.close {
		width: 34px;
		height: 34px;
		padding: 0;
		display: grid;
		place-items: center;
	}
	.lead {
		margin-top: 12px;
		font-size: 0.88rem;
	}
	.meter {
		height: 6px;
		margin-top: 12px;
		border-radius: 999px;
		background: var(--line);
		overflow: hidden;
	}
	.meter span {
		display: block;
		height: 100%;
		min-width: 3px;
		background: var(--signal);
	}
	.files {
		list-style: none;
		padding: 0;
		margin: 16px 0;
		border: 1px solid var(--line);
		border-radius: var(--radius-s);
		background: var(--bg-2);
	}
	.files li {
		display: flex;
		align-items: center;
		gap: 12px;
		padding: 8px 8px 8px 14px;
		border-bottom: 1px solid var(--line);
	}
	.files li:last-child {
		border-bottom: none;
	}
	.fname {
		flex: 1;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		font-size: 0.78rem;
	}
	.size {
		font-size: 0.74rem;
		color: var(--faint);
		white-space: nowrap;
	}
	.foot {
		display: flex;
		justify-content: space-between;
		align-items: center;
		gap: 12px;
	}
	.total {
		font-size: 1.2rem;
		color: var(--text);
		margin-right: 4px;
	}
	.nothing {
		margin: 18px 0;
		padding: 18px;
		text-align: center;
		border: 1px dashed var(--line-2);
		border-radius: var(--radius-s);
		font-size: 0.8rem;
	}
	.advanced {
		margin-top: 18px;
		padding-top: 14px;
		border-top: 1px solid var(--line);
	}
	.advanced summary {
		font-size: 0.85rem;
		color: var(--muted);
		width: max-content;
	}
	.mirror {
		display: flex;
		gap: 6px;
		margin-top: 10px;
	}
</style>
