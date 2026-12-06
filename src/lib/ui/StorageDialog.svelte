<script lang="ts">
	import { clearCache, deleteCached, listCached, type CachedEntry } from '../yue2/storage';
	import { app } from './app.svelte';
	import { formatBytes } from './format';

	let { open = $bindable(false) }: { open: boolean } = $props();

	let dialog: HTMLDialogElement | undefined = $state();
	let entries = $state<CachedEntry[]>([]);
	let estimate = $state<{ usage?: number; quota?: number }>({});
	let persisted = $state<boolean | null>(null);
	let base = $state(app.modelBase ?? '');
	let busy = $state(false);

	async function refresh() {
		try {
			entries = (await listCached()).sort((a, b) => b.size - a.size);
		} catch {
			entries = [];
		}
		estimate = (await navigator.storage?.estimate?.()) ?? {};
		persisted = (await navigator.storage?.persisted?.()) ?? null;
	}

	$effect(() => {
		if (!dialog) return;
		if (open && !dialog.open) {
			dialog.showModal();
			void refresh();
		} else if (!open && dialog.open) {
			dialog.close();
		}
	});

	async function remove(name: string) {
		busy = true;
		await deleteCached(name).catch(() => {});
		await refresh();
		busy = false;
	}

	async function removeAll() {
		if (!confirm('Delete every downloaded model file? They will be downloaded again when needed.'))
			return;
		busy = true;
		await app.releaseGpu();
		await clearCache().catch(() => {});
		await refresh();
		busy = false;
	}

	const total = $derived(entries.reduce((a, e) => a + e.size, 0));
</script>

<dialog bind:this={dialog} onclose={() => (open = false)} aria-labelledby="storage-title">
	<div class="row head">
		<h2 id="storage-title">Storage</h2>
		<button type="button" class="ghost" onclick={() => (open = false)} aria-label="Close">✕</button>
	</div>
	<p class="muted">
		Model files are downloaded once and kept in this browser's private storage (OPFS) for this site.
		{#if estimate.quota}
			Using {formatBytes(estimate.usage ?? 0)} of {formatBytes(estimate.quota)} available.
		{/if}
		{#if persisted === false}
			<br /><span class="faint">The browser may evict them under storage pressure.</span>
		{/if}
	</p>

	{#if entries.length}
		<ul class="files">
			{#each entries as e (e.name)}
				<li class="row">
					<span class="mono fname" title={e.name}>{e.name.replace(/^[0-9a-f]{16}-/, '')}</span>
					<span class="faint">{e.partial ? 'partial · ' : ''}{formatBytes(e.size)}</span>
					<button
						type="button"
						class="small ghost danger"
						disabled={busy}
						onclick={() => remove(e.name)}
					>
						Delete
					</button>
				</li>
			{/each}
		</ul>
		<div class="row foot">
			<span class="muted">{formatBytes(total)} in {entries.length} files</span>
			<button type="button" class="danger small" disabled={busy} onclick={removeAll}>
				Delete all
			</button>
		</div>
	{:else}
		<p class="faint">Nothing downloaded yet.</p>
	{/if}

	<details class="advanced">
		<summary class="faint">Advanced: local model mirror</summary>
		<p class="faint small">
			Read model files from a local server laid out as <span class="mono">
				&lt;repo&gt;/&lt;path&gt;
			</span> (with CORS and Range support) instead of Hugging Face. Files read this way are not cached.
		</p>
		<div class="row nowrap">
			<input type="url" placeholder="http://localhost:8090" bind:value={base} />
			<button type="button" class="small" onclick={() => app.setModelBase(base.trim() || null)}>
				Use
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
					Reset
				</button>
			{/if}
		</div>
		{#if app.modelBase}<p class="small">Using <span class="mono">{app.modelBase}</span></p>{/if}
	</details>
</dialog>

<style>
	dialog {
		width: min(640px, calc(100vw - 32px));
		background: var(--panel);
		color: var(--text);
		border: 1px solid var(--line-2);
		border-radius: var(--radius);
		padding: 20px;
	}
	dialog::backdrop {
		background: rgba(0, 0, 0, 0.6);
		backdrop-filter: blur(2px);
	}
	.head {
		justify-content: space-between;
	}
	.files {
		list-style: none;
		padding: 0;
		margin: 12px 0;
		display: grid;
		gap: 4px;
	}
	.files li {
		justify-content: space-between;
		flex-wrap: nowrap;
		padding: 6px 0;
		border-bottom: 1px solid var(--line);
	}
	.fname {
		flex: 1;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		font-size: 0.82rem;
	}
	.foot {
		justify-content: space-between;
	}
	.advanced {
		margin-top: 16px;
	}
	.small {
		font-size: 0.8rem;
	}
	.nowrap {
		flex-wrap: nowrap;
	}
</style>
