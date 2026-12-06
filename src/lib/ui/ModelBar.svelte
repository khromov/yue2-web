<script lang="ts">
	import { ENGINES, visibleEngines } from '../engines';
	import type { BackendId, ModelFamily } from '../yue2/backend';
	import { MODELS, DECODERS } from '../yue2/models';
	import { app, engineReady } from './app.svelte';
	import { formatBytes } from './format';

	let { onStorage }: { onStorage: () => void } = $props();

	const engines = $derived(visibleEngines(app.showMock));
	const engine = $derived(ENGINES[app.selection.engine]);
	const weightOptions = $derived(engine.models[app.selection.model] ?? []);
	const weight = $derived(weightOptions.find((w) => w.id === app.selection.weights));
	const decoder = $derived(engine.decoders.find((d) => d.id === app.selection.decoder));
	const download = $derived((weight?.bytes ?? 0) + (decoder?.bytes ?? 0));
	const notes = $derived([weight?.note, decoder?.note].filter(Boolean).join(' · '));

	function pickModel(m: ModelFamily) {
		app.selection.model = m;
		app.fixSelection();
	}
	function pickEngine(id: BackendId) {
		app.selection.engine = id;
		app.fixSelection();
	}
</script>

<section class="panel models" aria-label="Model">
	<div class="cards" role="radiogroup" aria-label="Model">
		{#each Object.values(MODELS) as m (m.id)}
			{@const available = !!engine.models[m.id]?.length}
			<button
				type="button"
				role="radio"
				aria-checked={app.selection.model === m.id}
				class="card"
				class:selected={app.selection.model === m.id}
				disabled={!available || app.busy}
				onclick={() => pickModel(m.id)}
			>
				<span class="name">{m.label}</span>
				<span class="meta">{m.params} · {m.layers} layers · {m.license}</span>
				<span class="desc">{m.description}</span>
			</button>
		{/each}
	</div>

	<div class="settings">
		<div class="engine">
			<span class="label" id="engine-label">Engine</span>
			<div class="segmented" role="radiogroup" aria-labelledby="engine-label">
				{#each engines as e (e.id)}
					{@const ready = engineReady(e)}
					<button
						type="button"
						role="radio"
						aria-checked={app.selection.engine === e.id}
						class:on={app.selection.engine === e.id}
						disabled={!ready || app.busy}
						title={ready ? e.description : `${e.description} (not available yet)`}
						onclick={() => pickEngine(e.id)}
					>
						{e.label}
						{#if !ready}<span class="soon">soon</span>{/if}
					</button>
				{/each}
			</div>
		</div>
		<div>
			<label for="weights">Weights</label>
			<select id="weights" bind:value={app.selection.weights} disabled={app.busy}>
				{#each weightOptions as w (w.id)}
					<option value={w.id}>{w.label} · {formatBytes(w.bytes)}</option>
				{/each}
			</select>
		</div>
		<div>
			<label for="decoder">Decoder</label>
			<select id="decoder" bind:value={app.selection.decoder} disabled={app.busy}>
				{#each engine.decoders as d (d.id)}
					<option value={d.id}>{DECODERS[d.id].label} · {formatBytes(d.bytes)}</option>
				{/each}
			</select>
		</div>
	</div>
	{#if notes}<p class="notes faint">{notes}</p>{/if}
	<div class="row foot">
		<span class="faint">
			First run downloads about <strong class="muted">{formatBytes(download)}</strong>, cached in
			your browser afterwards.
		</span>
		<button type="button" class="ghost small" onclick={onStorage}>Storage…</button>
	</div>
</section>

<style>
	.models {
		display: grid;
		gap: 14px;
	}
	.cards {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 10px;
	}
	.card {
		text-align: left;
		display: grid;
		gap: 3px;
		padding: 12px 14px;
		background: var(--bg-2);
		border: 1px solid var(--line-2);
	}
	.card.selected {
		border-color: var(--accent);
		background: linear-gradient(180deg, rgba(255, 138, 91, 0.09), rgba(255, 138, 91, 0.02));
	}
	.name {
		font-weight: 700;
	}
	.meta {
		font-size: 0.75rem;
		color: var(--accent-2);
		font-weight: 600;
	}
	.desc {
		font-size: 0.8rem;
		color: var(--muted);
		font-weight: 400;
	}
	.settings {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 12px;
		align-items: end;
	}
	.engine {
		grid-column: 1 / -1;
	}
	.notes {
		margin: -6px 0 0;
		font-size: 0.78rem;
	}
	.segmented {
		display: flex;
		background: var(--bg-2);
		border: 1px solid var(--line-2);
		border-radius: var(--radius-s);
		padding: 3px;
		gap: 3px;
	}
	.segmented button {
		flex: 1;
		border: none;
		background: transparent;
		padding: 6px 8px;
		font-size: 0.85rem;
		color: var(--muted);
		white-space: nowrap;
	}
	.segmented button.on {
		background: var(--panel-2);
		color: var(--text);
		box-shadow: inset 0 0 0 1px var(--line-2);
	}
	.soon {
		font-size: 0.68rem;
		color: var(--faint);
		margin-left: 4px;
		text-transform: uppercase;
	}
	.foot {
		justify-content: space-between;
		font-size: 0.82rem;
	}
	@media (max-width: 720px) {
		.cards,
		.settings {
			grid-template-columns: 1fr;
		}
	}
</style>
