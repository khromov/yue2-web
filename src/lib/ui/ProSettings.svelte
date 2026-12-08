<script lang="ts">
	import { external, rich, t } from '../i18n/i18n.svelte';
	import type { MessageKey } from '../i18n/messages';
	import Rich from '../i18n/Rich.svelte';
	import { PRESETS } from '../yue2/request';
	import { randomSeed } from '../yue2/rng';
	import type { SamplingParams } from '../yue2/sampling';
	import { SOLVERS } from '../yue2/solver';
	import { app } from './app.svelte';

	// −1 is the protocol default: 1.01 without a score, none with one
	const cfg = $derived(
		app.request.cfgScale < 0 ? (app.request.cot === 'off' ? 1.01 : 1) : app.request.cfgScale
	);
	const lyricsCfg = $derived(app.request.cfgLyrics ?? cfg);
	const streams = $derived(cfg === 1 && lyricsCfg === cfg ? 1 : lyricsCfg !== cfg ? 3 : 2);
	const evals = $derived(
		app.request.steps * (SOLVERS.find((s) => s.id === app.request.solver)?.evalsPerStep ?? 1)
	);
	const sameLyrics = $derived(app.request.cfgLyrics === null);

	function resetAll() {
		if (confirm(t('pro.resetConfirm'))) app.resetSettings();
	}
	const solver = $derived(SOLVERS.find((s) => s.id === app.request.solver));

	const stages = [
		{ key: 'abcSampling', label: 'pro.samplingScore' },
		{ key: 'semanticSampling', label: 'pro.samplingMusic' }
	] as const;
	const fields = [
		{ key: 'temperature', label: 'pro.temperature', step: 0.01, min: 0, max: 5 },
		{ key: 'topP', label: 'pro.topP', step: 0.01, min: 0.01, max: 1 },
		{ key: 'topK', label: 'pro.topK', step: 1, min: 1, max: 1000 },
		{ key: 'repetitionPenalty', label: 'pro.repetition', step: 0.005, min: 0.5, max: 3 },
		{ key: 'penaltyWindow', label: 'pro.window', step: 1, min: 1, max: 100 },
		{ key: 'minTokens', label: 'pro.minTokens', step: 1, min: 0, max: 24000 },
		{ key: 'maxTokens', label: 'pro.maxTokens', step: 1, min: 1, max: 24000 }
	] as const satisfies readonly {
		key: keyof SamplingParams;
		label: MessageKey;
		step: number;
		min: number;
		max: number;
	}[];
</script>

{#snippet die()}
	<svg class="btn-icon" viewBox="0 0 16 16" aria-hidden="true">
		<rect
			x="2.5"
			y="2.5"
			width="11"
			height="11"
			rx="2.5"
			fill="none"
			stroke="currentColor"
			stroke-width="1.4"
		/><circle cx="5.6" cy="5.6" r="1.1" fill="currentColor" /><circle
			cx="8"
			cy="8"
			r="1.1"
			fill="currentColor"
		/><circle cx="10.4" cy="10.4" r="1.1" fill="currentColor" />
	</svg>
{/snippet}

<section class="panel pro" aria-label={t('pro.region')}>
	<div class="mod-head">
		<h2>{t('pro.title')}</h2>
		<select
			autocomplete="off"
			class="preset"
			aria-label={t('pro.applyPreset')}
			value=""
			onchange={(e) => {
				app.applyPreset(e.currentTarget.value);
				e.currentTarget.value = '';
			}}
		>
			<option value="" disabled>{t('pro.presetPlaceholder')}</option>
			{#each PRESETS as p (p.id)}
				<option value={p.id}>{external(p.label)}</option>
			{/each}
		</select>
	</div>

	<div class="group">
		<h3>{t('pro.guidance')}</h3>
		<div class="grid-2">
			<div>
				<label for="cfg">
					{t('pro.cfgMusic')} <span class="faint">{t('pro.cfgMusicNote')}</span>
				</label>
				<input
					autocomplete="off"
					id="cfg"
					type="number"
					min="-1"
					max="10"
					step="0.1"
					value={app.request.cfgScale}
					oninput={(e) => {
						const v = e.currentTarget.valueAsNumber;
						if (Number.isFinite(v)) app.request.cfgScale = v;
					}}
				/>
			</div>
			<div>
				<label for="cfgl">{t('pro.cfgLyrics')}</label>
				<div class="row nowrap">
					<input
						autocomplete="off"
						id="cfgl"
						type="number"
						min="0"
						max="10"
						step="0.1"
						disabled={sameLyrics}
						value={app.request.cfgLyrics ?? app.request.cfgScale}
						oninput={(e) => {
							// keep the last valid value while the field is being retyped
							const v = e.currentTarget.valueAsNumber;
							if (Number.isFinite(v)) app.request.cfgLyrics = v;
						}}
					/>
					<label class="check">
						<input
							autocomplete="off"
							type="checkbox"
							checked={sameLyrics}
							onchange={(e) =>
								(app.request.cfgLyrics = e.currentTarget.checked ? null : app.request.cfgScale)}
						/>
						{t('pro.same')}
					</label>
				</div>
			</div>
		</div>
		<p class="hint">
			{t('pro.streams', { count: streams })}
			<Rich parts={rich('pro.guidanceHint', { formula: 'U + g·(S − U) + gₗ·(C − S)' })} />
		</p>
	</div>

	<details class="group">
		<summary class="disclose"><h3>{t('pro.sampling')}</h3></summary>
		<div class="table-wrap">
			<table class="sampling">
				<thead>
					<tr>
						<th></th>
						{#each stages as s (s.key)}<th scope="col">{t(s.label)}</th>{/each}
					</tr>
				</thead>
				<tbody>
					{#each fields as f (f.key)}
						<tr>
							<th scope="row">{t(f.label)}</th>
							{#each stages as s (s.key)}
								<td>
									<input
										autocomplete="off"
										type="number"
										class="mono"
										aria-label={t('pro.samplingCell', { stage: t(s.label), field: t(f.label) })}
										step={f.step}
										min={f.min}
										max={f.max}
										bind:value={app.request[s.key][f.key]}
									/>
								</td>
							{/each}
						</tr>
					{/each}
				</tbody>
			</table>
		</div>
		<p class="hint"><Rich parts={rich('pro.samplingHint')} /></p>
	</details>

	<div class="group">
		<h3>{t('pro.sound')}</h3>
		<div class="grid-2">
			<div>
				<label for="steps">{t('pro.steps')}</label>
				<input
					autocomplete="off"
					id="steps"
					type="number"
					min="1"
					max="200"
					step="1"
					bind:value={app.request.steps}
				/>
			</div>
			<div>
				<label for="solver">{t('pro.solver')}</label>
				<select autocomplete="off" id="solver" bind:value={app.request.solver}>
					{#each SOLVERS as s (s.id)}
						<option value={s.id}>{external(s.label)}</option>
					{/each}
				</select>
			</div>
		</div>
		<p class="hint">
			{t('pro.evalsHint', { count: evals, note: solver ? external(solver.note) : '' })}
		</p>
	</div>

	<div class="group">
		<h3>{t('pro.seeds')}</h3>
		<label class="check">
			<input autocomplete="off" type="checkbox" bind:checked={app.keepSeeds} />
			{t('pro.keepSeeds')}
		</label>
		<div class="grid-2">
			<div>
				<label for="lmseed">
					{t('pro.musicSeed')} <span class="faint">{t('pro.musicSeedNote')}</span>
				</label>
				<div class="seed">
					<input
						autocomplete="off"
						id="lmseed"
						class="mono"
						type="number"
						min="-1"
						step="1"
						bind:value={app.request.lmSeed}
					/>
					<button
						type="button"
						class="ghost dice"
						title={t('pro.newSeed')}
						aria-label={t('pro.newMusicSeed')}
						onclick={() => (app.request.lmSeed = randomSeed())}
					>
						{@render die()}
					</button>
				</div>
			</div>
			<div>
				<label for="seed">
					{t('pro.soundSeed')} <span class="faint">{t('pro.soundSeedNote')}</span>
				</label>
				<div class="seed">
					<input
						autocomplete="off"
						id="seed"
						class="mono"
						type="number"
						min="-1"
						step="1"
						bind:value={app.request.seed}
					/>
					<button
						type="button"
						class="ghost dice"
						title={t('pro.newSeed')}
						aria-label={t('pro.newSoundSeed')}
						onclick={() => (app.request.seed = randomSeed())}
					>
						{@render die()}
					</button>
				</div>
			</div>
		</div>
		<p class="hint">{t('pro.seedsHint')}</p>
	</div>

	<div class="group">
		<h3>{t('pro.scoreGuard')}</h3>
		<div class="row guard">
			<label class="check">
				<input autocomplete="off" type="checkbox" bind:checked={app.request.scoreGuard} />
				{t('pro.replan')}
			</label>
			<label class="check retries">
				{t('pro.retries')}
				<input
					autocomplete="off"
					type="number"
					class="mono"
					min="0"
					max="8"
					step="1"
					bind:value={app.request.planRetries}
					disabled={!app.request.scoreGuard}
				/>
			</label>
		</div>
	</div>

	<div class="group">
		<h3>{t('pro.fastMode')}</h3>
		<div class="row guard">
			<label class="check">
				<input
					autocomplete="off"
					type="checkbox"
					checked={app.request.fast !== false}
					onchange={(e) => (app.request.fast = e.currentTarget.checked)}
				/>
				{t('pro.fastKernels')}
			</label>
		</div>
		<p class="hint">{t('pro.fastHint')}</p>
	</div>

	<div class="group">
		<h3>{t('pro.reset')}</h3>
		<div class="row">
			<button type="button" class="small danger" disabled={app.busy} onclick={resetAll}>
				{t('pro.resetButton')}
			</button>
		</div>
		<p class="hint">{t('pro.resetHint')}</p>
	</div>
</section>

<style>
	.pro {
		display: grid;
		gap: 0;
	}
	.pro > .mod-head {
		margin-bottom: 8px;
	}
	.preset {
		width: auto;
		max-width: 52%;
		padding: 7px 34px 7px 12px;
		font-size: 0.82rem;
		border-radius: 999px;
	}
	.group {
		display: grid;
		gap: 10px;
		padding: 18px 0;
		border-top: 1px solid var(--line);
	}
	.group:last-child {
		padding-bottom: 0;
	}
	.hint {
		margin: 0;
	}
	.check {
		display: inline-flex;
		align-items: center;
		gap: 9px;
		margin: 0;
		font-weight: 500;
		color: var(--muted);
	}
	.nowrap {
		flex-wrap: nowrap;
	}
	.nowrap .check {
		white-space: nowrap;
	}
	.seed {
		display: flex;
		gap: 6px;
	}
	.dice {
		flex: none;
		width: 42px;
		display: grid;
		place-items: center;
		font-size: 1.05rem;
		border: 1px solid var(--line-2);
	}
	.guard {
		justify-content: space-between;
	}
	.retries {
		white-space: nowrap;
	}
	.retries input {
		width: 70px;
		padding: 6px 8px;
	}
	summary {
		width: max-content;
		color: var(--muted);
	}
	summary h3 {
		display: inline;
	}
	.table-wrap {
		overflow-x: auto;
	}
	.sampling {
		width: 100%;
		border-collapse: collapse;
		font-size: 0.85rem;
	}
	.sampling th {
		text-align: left;
		font-weight: 600;
		color: var(--muted);
		padding: 4px 8px 4px 0;
		white-space: nowrap;
	}
	.sampling thead th {
		font-size: 0.78rem;
		color: var(--faint);
	}
	.sampling td {
		padding: 3px 4px;
		min-width: 96px;
	}
	.sampling input {
		padding: 6px 9px;
		font-size: 0.84rem;
	}
	@media (max-width: 520px) {
		.preset {
			max-width: 100%;
			width: 100%;
		}
	}
</style>
