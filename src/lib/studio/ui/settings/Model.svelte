<!-- What writes and paints the songs: the model, its weights, the decoder and the engine. -->
<script lang="ts">
	import { ENGINES, visibleEngines } from '../../../engines';
	import { external } from '../../../i18n/i18n.svelte';
	import { remoteSelection } from '../../../remote/client';
	import { formatBytes } from '../../../ui/format';
	import { defaultSelection } from '../../../ui/settings';
	import type { BackendId, DecoderId, ModelFamily } from '../../../yue2/backend';
	import { DECODERS, MODELS } from '../../../yue2/models';
	import type { Selection } from '../../../yue2/pipeline';
	import { settingsTexts } from '../../i18n/settings';
	import { studio } from '../../state/studio.svelte';
	import { stateTexts } from '../../state/texts';
	import Segmented from '../kit/Segmented.svelte';
	import Choice from './Choice.svelte';
	import Group from './Group.svelte';
	import Licence from './Licence.svelte';
	import { cardMemory, machineOf, suits } from './machine';
	import Radio from './Radio.svelte';
	import Row from './Row.svelte';
	import { decoderFiles, weightFiles } from './shelf';
	import type { Shelf } from './shelf.svelte';

	let { shelf }: { shelf: Shelf } = $props();

	const { t, has } = settingsTexts;
	const { setup } = studio;

	const chosen = $derived(setup.values.selection);
	const engine = $derived(ENGINES[chosen.engine]);
	const weights = $derived(engine.models[chosen.model] ?? []);
	const usual = defaultSelection();
	const changed = $derived(
		(Object.keys(usual) as (keyof Selection)[]).some((key) => usual[key] !== chosen[key])
	);
	const pick = (change: Partial<Selection>) => setup.set({ selection: { ...chosen, ...change } });
	/** Another engine has other files: its own choice of them, for the same model. */
	const pickEngine = (id: BackendId) => pick({ engine: id, weights: '', decoder: usual.decoder });

	/** A server has its own files, and runs what is nearest to the choice. */
	const remote = $derived(setup.place === 'server');
	const there = $derived(remote && setup.server ? remoteSelection(chosen, setup.server) : null);
	const lacks = (model: ModelFamily, id?: string) => {
		if (!remote || !setup.server) return false;
		const has = setup.server.models[model];
		return id === undefined ? !has?.length : chosen.engine === 'webgpu-gguf' && !has?.includes(id);
	};

	const machine = machineOf(
		typeof navigator === 'undefined'
			? undefined
			: (navigator as Navigator & { deviceMemory?: number }).deviceMemory
	);
	/** Seconds of the song the memory is told for. */
	const SONG = 180;

	const textOf = (id: string): string => {
		// the larger file is what the authors of the 4.6B name; the 3B's say nothing
		const key = `model.${id}${id === 'Q8_0' && chosen.model === 'ftw-4.6b' ? '.authors' : ''}`;
		return has(key) ? t(key as 'model.Q6_K') : '';
	};
	const engines = $derived(visibleEngines(false).map((e) => ({ value: e.id, label: e.label })));
	/** What the model's card says of size: the weights chosen, or the ones it would have. */
	const sizeOf = (model: ModelFamily): number => {
		const all = engine.models[model] ?? [];
		return (all.find((w) => w.id === chosen.weights) ?? all.find((w) => w.default) ?? all[0])
			?.bytes;
	};
</script>

<Group id="model" {changed} onreset={() => setup.set({ selection: usual })}>
	<Row label={t('model.song')} words="YuE2 RS-FTW 4.6B 3B 3.6B licence model" wide bare>
		<div class="models" role="radiogroup" aria-label={t('model.song')}>
			{#each Object.values(MODELS) as m (m.id)}
				{@const on = chosen.model === m.id}
				{@const missing = !engine.models[m.id]?.length || lacks(m.id)}
				{@const better = m.id === 'ftw-4.6b'}
				<div class={['model', { chosen: on }]}>
					<label class={{ off: missing }}>
						<span class="top">
							<span class="readout">{t(better ? 'model.better' : 'model.faster')}</span>
							<Radio
								name="settings-model"
								value={m.id}
								checked={on}
								disabled={missing}
								cover
								onchoose={() => pick({ model: m.id })}
							/>
						</span>
						<span class="name mono">{m.label}</span>
						<span class="text">{t(better ? 'model.betterText' : 'model.fasterText')}</span>
						<span class="text more">{external(m.description)}</span>
					</label>
					{#if missing && remote}<p class="text">{stateTexts.t('error.server-no-model')}</p>{/if}
					<dl>
						<dt>{t('files.size')}</dt>
						<dd class="mono">{m.params} · {formatBytes(sizeOf(m.id))}</dd>
					</dl>
					<Licence of={m.label} text={m.license} page={m.homepage} />
				</div>
			{/each}
		</div>
	</Row>

	{#if !lacks(chosen.model)}
		<Row
			label={t('model.weights')}
			text={t('model.weightsText')}
			words="GGUF quant Q6_K Q8_0 int8 int4 GB"
			wide
		>
			{#snippet more()}
				{#if there}
					<p>
						{t('model.serverRuns', {
							weights: there.weights,
							decoder: DECODERS[there.decoder]?.label ?? there.decoder
						})}
					</p>
				{:else if !remote}
					<p>
						{#if machine.gigabytes === null}
							{t('model.machineUnknown')}
						{:else}
							{t(machine.orMore ? 'model.machineMore' : 'model.machine', {
								gigabytes: machine.gigabytes
							})}
						{/if}
					</p>
				{/if}
			{/snippet}
			<div class="list" role="radiogroup" aria-label={t('model.weights')}>
				{#each weights as w (w.id)}
					{@const need = cardMemory(chosen.model, w.id, SONG)}
					{@const fit = remote ? 'unknown' : suits(need, machine)}
					<Choice
						group="settings-weights"
						value={w.id}
						chosen={chosen.weights === w.id}
						title={w.label}
						mono
						text={textOf(w.id)}
						bytes={w.bytes}
						here={shelf.of(weightFiles(chosen.engine, chosen.model, w.id))}
						{shelf}
						needed={!remote}
						why={lacks(chosen.model, w.id) && t('model.serverLacks')}
						onchoose={(id: string) => pick({ weights: id })}
					>
						{#snippet beside()}
							{#if w.default}<span class="chip">{t('model.usual')}</span>{/if}
							{#if fit === 'fits'}<span class="chip">{t('model.fits')}</span>{/if}
							{#if fit === 'tight'}<span class="chip tight">{t('model.tight')}</span>{/if}
						{/snippet}
						{#if need !== null && !remote}
							<p class="need">{t('model.memory', { size: formatBytes(need) })}</p>
						{/if}
					</Choice>
				{/each}
			</div>
		</Row>
	{/if}

	<Row label={t('model.decoder')} text={t('model.decoderText')} words="VAE RS x3 decoder" wide>
		<div class="list" role="radiogroup" aria-label={t('model.decoder')}>
			{#each engine.decoders as d (d.id)}
				{@const { label, license, homepage } = DECODERS[d.id]}
				{@const gone = remote && !!setup.server && !setup.server.decoders.includes(d.id)}
				<Choice
					group="settings-decoder"
					value={d.id}
					chosen={chosen.decoder === d.id}
					title={label}
					mono
					text={t(`model.${d.id}`)}
					bytes={d.bytes}
					here={shelf.of(decoderFiles(chosen.engine, d.id))}
					{shelf}
					needed={!remote}
					why={gone && t('model.serverLacks')}
					onchoose={(id: DecoderId) => pick({ decoder: id })}
				>
					{#snippet beside()}
						{#if d.default}<span class="chip">{t('model.usual')}</span>{/if}
					{/snippet}
					<Licence of={label} text={license} page={homepage} />
				</Choice>
			{/each}
		</div>
	</Row>

	{#if !remote}
		<Row
			label={t('model.engine')}
			text="{t('model.engineText')} {external(engine.description)}"
			words="WebGPU ONNX engine runtime"
		>
			<Segmented
				label={t('model.engine')}
				options={engines}
				bind:value={() => chosen.engine, pickEngine}
			/>
		</Row>
	{/if}
</Group>

<style>
	.models {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 12px;
	}
	.model {
		position: relative;
		display: grid;
		align-content: start;
		gap: 10px;
		padding: 16px;
		border: 1px solid var(--line);
		border-radius: 10px;
		background: var(--bg-2);
		transition: border-color 0.15s;
	}
	.model:hover {
		border-color: var(--line-2);
	}
	.model.chosen {
		border-color: var(--signal-line);
	}
	label {
		display: grid;
		gap: 5px;
		margin: 0;
		font-weight: 400;
		letter-spacing: 0;
		color: var(--text);
		cursor: pointer;
	}
	label.off {
		color: var(--faint);
		cursor: not-allowed;
	}
	.model :global(a) {
		position: relative;
		z-index: 1;
	}
	.top {
		display: flex;
		align-items: center;
		justify-content: space-between;
	}
	.readout {
		font-family: var(--display);
		font-size: 1.35rem;
		font-weight: 700;
		letter-spacing: -0.03em;
		line-height: 1.3;
	}
	.chosen .readout {
		color: var(--signal);
	}
	.name {
		font-size: 0.78rem;
		color: var(--muted);
	}
	.text {
		font-size: 0.82rem;
		line-height: 1.5;
	}
	.text.more {
		color: var(--muted);
	}
	dl {
		display: flex;
		gap: 10px;
		margin: 0;
		font-size: 0.8rem;
	}
	dt {
		color: var(--faint);
	}
	dd {
		margin: 0;
	}
	.list {
		display: grid;
		gap: 8px;
	}
	.chip {
		padding: 1px 9px;
		font-size: 0.72rem;
	}
	.chip.tight {
		border-color: rgba(255, 203, 92, 0.4);
		color: var(--warn);
	}
	.need {
		font-size: 0.78rem;
		color: var(--faint);
	}
	@container settings (max-width: 620px) {
		.models {
			grid-template-columns: 1fr;
		}
	}
</style>
