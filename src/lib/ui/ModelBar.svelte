<script lang="ts">
	import { ENGINES, visibleEngines } from '../engines';
	import { external, t } from '../i18n/i18n.svelte';
	import type { BackendId, ModelFamily } from '../yue2/backend';
	import { MODELS, DECODERS } from '../yue2/models';
	import { remoteSelection } from '../remote/client';
	import { app, engineReady } from './app.svelte';
	import { formatBytes } from './format';
	import { plainModelName, plainModelNote } from './labels';

	let { onStorage }: { onStorage: () => void } = $props();

	// Simple mode shows the choice in plain words: the engine, the files, the GPU and their notes
	// are Pro mode's. The selection itself is the same in both modes.
	const pro = $derived(app.mode === 'pro');
	const engines = $derived(visibleEngines(app.showMock));
	const engine = $derived(ENGINES[app.selection.engine]);
	const weightOptions = $derived(engine.models[app.selection.model] ?? []);
	const weight = $derived(weightOptions.find((w) => w.id === app.selection.weights));
	const decoder = $derived(engine.decoders.find((d) => d.id === app.selection.decoder));
	const download = $derived((weight?.bytes ?? 0) + (decoder?.bytes ?? 0));
	const notes = $derived(
		[weight?.note, decoder?.note]
			.filter((n): n is string => !!n)
			.map(external)
			.join(' · ')
	);

	// In the cloud: what it would run for this selection, and how busy it is
	const remoteSel = $derived(
		app.remoteInfo ? remoteSelection($state.snapshot(app.selection), app.remoteInfo) : null
	);
	const remoteStatus = $derived.by(() => {
		const info = app.remoteInfo;
		if (app.remoteUp === false) return { text: t('rig.remoteDown'), warn: true };
		if (!info) return null;
		if (!remoteSel) return { text: t('rig.remoteNoModel'), warn: true };
		// the queue as a number, 0 included, and whether a song is being made now
		const queue = { count: info.waiting };
		return {
			text: t(info.running ? 'rig.remoteQueueRunning' : 'rig.remoteQueue', queue),
			warn: false
		};
	});

	function pickModel(m: ModelFamily) {
		app.selection.model = m;
		app.fixSelection();
	}
	function pickEngine(id: BackendId) {
		app.selection.engine = id;
		app.fixSelection();
	}
</script>

<section class="panel models" aria-label={t('rig.region')}>
	<div class="mod-head">
		<h2>{t('rig.region')}</h2>
		<button type="button" class="ghost small" onclick={onStorage}>
			<svg class="btn-icon" viewBox="0 0 16 16" aria-hidden="true">
				<path
					d="M2.5 4.5c0-1.1 2.46-2 5.5-2s5.5.9 5.5 2-2.46 2-5.5 2-5.5-.9-5.5-2Zm0 0v7c0 1.1 2.46 2 5.5 2s5.5-.9 5.5-2v-7M2.5 8c0 1.1 2.46 2 5.5 2s5.5-.9 5.5-2"
					fill="none"
					stroke="currentColor"
					stroke-width="1.4"
				/>
			</svg>
			{t('rig.storage')}
		</button>
	</div>

	{#if app.remoteOffered}
		<div class="where">
			<span class="label" id="where-label">{t('rig.runOn')}</span>
			<div class="segmented" role="radiogroup" aria-labelledby="where-label">
				<!-- the cloud first: it runs for any visitor, this device only on a strong GPU. Songs
				     go where runsRemote says: here while the cloud is offline, which greys it out -->
				{#each [true, false] as remote (remote)}
					<button
						type="button"
						role="radio"
						aria-checked={app.runsRemote === remote}
						class:on={app.runsRemote === remote}
						disabled={app.busy || (remote && app.remoteOnline === false)}
						onclick={() => app.setUseRemote(remote)}
					>
						<span class="led" class:on={app.runsRemote === remote} aria-hidden="true"></span>
						{t(remote ? 'rig.remote' : 'rig.thisDevice')}
					</button>
				{/each}
			</div>
			{#if app.remoteOnline === false}
				<p class="hint offline">{t('rig.remoteOffline')}</p>
			{:else if app.runsRemote}
				<p class="remote-note">{t('rig.remoteNote')}</p>
				{#if remoteStatus}
					<p class="hint" class:warn={remoteStatus.warn} class:queue={!remoteStatus.warn}>
						{remoteStatus.text}
					</p>
				{/if}
				<!-- what the cloud runs for this choice: its engine, files and GPU are Pro mode's -->
				{#if pro && remoteSel}
					<p class="hint mono">
						<!-- a decoder this page doesn't know (a newer backend): its id -->
						{ENGINES[remoteSel.engine]?.label ?? remoteSel.engine} · {remoteSel.weights} · {DECODERS[
							remoteSel.decoder
						]?.label ?? remoteSel.decoder}{app.remoteInfo?.gpu ? ` · ${app.remoteInfo.gpu}` : ''}
					</p>
				{/if}
			{/if}
		</div>
	{/if}

	<div class="cards" role="radiogroup" aria-label={t('rig.model')}>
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
				{#if pro}<span class="name">{m.label}</span>{/if}
				<span class="card-top">
					<span class="led" class:on={app.selection.model === m.id} aria-hidden="true"></span>
					{#if pro}
						<span class="params">{m.params}</span>
					{:else}
						<span class="params word">{plainModelName(m.id)}</span>
					{/if}
				</span>
				{#if pro}
					<span class="meta">{t('rig.layers', { count: m.layers })} · {m.license}</span>
					<span class="desc">{external(m.description)}</span>
				{:else}
					<span class="plain">{plainModelNote(m.id, app.runsRemote)}</span>
					<span class="meta">{t('rig.nonCommercial')}</span>
				{/if}
			</button>
		{/each}
	</div>

	{#if pro}
		<div class="settings">
			<div class="engine">
				<span class="label" id="engine-label">{t('rig.engine')}</span>
				<div class="segmented" role="radiogroup" aria-labelledby="engine-label">
					{#each engines as e (e.id)}
						{@const ready = engineReady(e)}
						<button
							type="button"
							role="radio"
							aria-checked={app.selection.engine === e.id}
							class:on={app.selection.engine === e.id}
							disabled={!ready || app.busy}
							title={ready
								? external(e.description)
								: t('rig.notYet', { description: external(e.description) })}
							onclick={() => pickEngine(e.id)}
						>
							<span class="led" class:on={app.selection.engine === e.id} aria-hidden="true"></span>
							{e.label}
							{#if !ready}<span class="soon">{t('rig.soon')}</span>{/if}
						</button>
					{/each}
				</div>
				{#if app.gpu?.ok && app.gpu.adapter}
					<p class="hint">{t('rig.gpu', { adapter: app.gpu.adapter })}</p>
				{/if}
			</div>
			<div>
				<label for="weights">{t('rig.weights')}</label>
				<select
					autocomplete="off"
					id="weights"
					bind:value={app.selection.weights}
					disabled={app.busy}
				>
					{#each weightOptions as w (w.id)}
						<option value={w.id}>{w.label} · {formatBytes(w.bytes)}</option>
					{/each}
				</select>
			</div>
			<div>
				<label for="decoder">{t('rig.decoder')}</label>
				<select
					autocomplete="off"
					id="decoder"
					bind:value={app.selection.decoder}
					disabled={app.busy}
				>
					{#each engine.decoders as d (d.id)}
						<option value={d.id}>{DECODERS[d.id].label} · {formatBytes(d.bytes)}</option>
					{/each}
				</select>
			</div>
		</div>
		{#if notes}<p class="hint notes">{notes}</p>{/if}
	{/if}
	<!-- the download is this device's: a song made in the cloud downloads nothing here -->
	{#if !app.runsRemote}
		<div class="foot">
			<span class="dl">
				<span class="size">{formatBytes(download)}</span>
				<span class="faint">{t(pro ? 'rig.download' : 'rig.downloadOnce')}</span>
			</span>
		</div>
	{/if}
</section>

<style>
	.models {
		display: grid;
		gap: 16px;
	}
	.cards {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 12px;
	}
	.card {
		position: relative;
		text-align: left;
		display: grid;
		align-content: start;
		gap: 4px;
		padding: 14px 16px 16px;
		border-radius: var(--radius-m);
		background: var(--bg-2);
		border: 1px solid var(--line);
		box-shadow: inset 0 2px 8px rgba(0, 0, 0, 0.35);
		font-weight: 400;
	}
	.card:hover:not(:disabled) {
		background: #121216;
		border-color: var(--line-2);
	}
	.card.selected,
	.card.selected:hover:not(:disabled) {
		border-color: var(--signal-line);
		background: #121216;
		box-shadow:
			inset 0 1px 0 rgba(255, 255, 255, 0.04),
			0 0 0 1px rgba(214, 255, 60, 0.12);
	}
	.card-top {
		order: -1;
		display: flex;
		justify-content: space-between;
		align-items: center;
		margin-bottom: 6px;
	}
	.params {
		font-family: var(--display);
		font-weight: 800;
		font-size: 1.7rem;
		line-height: 1;
		letter-spacing: -0.04em;
		color: var(--faint);
		transition: color 0.2s;
	}
	.selected .params {
		color: var(--signal);
	}
	/* simple mode: a word in the readout's place */
	.params.word {
		font-size: 1.45rem;
		letter-spacing: -0.03em;
	}
	.name {
		font-weight: 650;
		font-size: 0.95rem;
	}
	.meta {
		font-size: 0.76rem;
		color: var(--muted);
	}
	.plain {
		font-size: 0.85rem;
		line-height: 1.45;
	}
	.desc {
		margin-top: 4px;
		font-size: 0.8rem;
		line-height: 1.45;
		color: var(--faint);
	}
	.settings {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 14px;
		align-items: end;
	}
	.engine {
		grid-column: 1 / -1;
	}
	.where .hint {
		margin-top: 8px;
	}
	/* what the cloud is, in a box of its own: neutral (amber boxes are warnings) */
	.remote-note {
		margin-top: 10px;
		padding: 10px 14px;
		border: 1px solid var(--line);
		border-radius: var(--radius-s);
		background: var(--bg-2);
		font-size: 0.82rem;
		line-height: 1.45;
		color: var(--muted);
	}
	.where .hint + .hint {
		margin-top: 2px;
	}
	.hint.warn {
		color: var(--warn);
	}
	/* why Cloud is greyed out: a fact, not a warning (nothing for the visitor to fix) */
	.hint.offline {
		color: var(--muted);
	}
	/* the cloud's queue: bold, a soft yellow (the full amber is for the warnings above) */
	.hint.queue {
		font-weight: 650;
		color: color-mix(in oklab, var(--warn) 70%, var(--text));
	}
	.segmented .led {
		width: 6px;
		height: 6px;
	}
	.soon {
		font-size: 0.72rem;
		font-weight: 500;
		color: var(--faint);
	}
	.notes {
		margin-top: -8px;
	}
	.foot {
		display: flex;
		justify-content: space-between;
		align-items: center;
		gap: 10px;
		padding-top: 14px;
		border-top: 1px solid var(--line);
	}
	.dl {
		display: flex;
		align-items: baseline;
		gap: 10px;
		flex-wrap: wrap;
		font-size: 0.8rem;
	}
	.size {
		font-family: var(--display);
		font-weight: 700;
		font-size: 1.15rem;
		letter-spacing: -0.02em;
		color: var(--text);
	}
	@media (max-width: 720px) {
		.cards,
		.settings {
			grid-template-columns: 1fr;
		}
		.segmented {
			flex-direction: column;
		}
		.segmented button {
			justify-content: flex-start;
			padding: 9px 12px;
		}
	}
</style>
