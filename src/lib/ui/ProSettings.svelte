<script lang="ts">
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

	const stages: { key: 'abcSampling' | 'semanticSampling'; label: string }[] = [
		{ key: 'abcSampling', label: 'Score' },
		{ key: 'semanticSampling', label: 'Music tokens' }
	];
	const fields: {
		key: keyof SamplingParams;
		label: string;
		step: number;
		min: number;
		max: number;
	}[] = [
		{ key: 'temperature', label: 'Temperature', step: 0.01, min: 0, max: 5 },
		{ key: 'topP', label: 'Top-p', step: 0.01, min: 0.01, max: 1 },
		{ key: 'topK', label: 'Top-k', step: 1, min: 1, max: 1000 },
		{ key: 'repetitionPenalty', label: 'Repetition', step: 0.005, min: 0.5, max: 3 },
		{ key: 'penaltyWindow', label: 'Window', step: 1, min: 1, max: 100 },
		{ key: 'minTokens', label: 'Min tokens', step: 1, min: 0, max: 24000 },
		{ key: 'maxTokens', label: 'Max tokens', step: 1, min: 1, max: 24000 }
	];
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

<section class="panel pro" aria-label="Advanced settings">
	<div class="mod-head">
		<span class="idx">03</span>
		<h2>Generation</h2>
		<select
			class="preset"
			aria-label="Apply a preset"
			value=""
			onchange={(e) => {
				app.applyPreset(e.currentTarget.value);
				e.currentTarget.value = '';
			}}
		>
			<option value="" disabled>Apply preset…</option>
			{#each PRESETS as p (p.id)}
				<option value={p.id}>{p.label}</option>
			{/each}
		</select>
	</div>

	<div class="group">
		<div class="group-head">
			<h3>Guidance</h3>
			<span class="readout mono">{streams} stream{streams > 1 ? 's' : ''} / token</span>
		</div>
		<div class="grid-2">
			<div>
				<label for="cfg">
					Music (style) <span class="faint">· 1 = off · −1 = protocol default</span>
				</label>
				<input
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
				<label for="cfgl">Lyrics</label>
				<div class="row nowrap">
					<input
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
							type="checkbox"
							checked={sameLyrics}
							onchange={(e) =>
								(app.request.cfgLyrics = e.currentTarget.checked ? null : app.request.cfgScale)}
						/>
						same
					</label>
				</div>
			</div>
		</div>
		<p class="hint">
			{streams} stream{streams > 1 ? 's' : ''} per music token. Dual guidance pulls toward the style and
			the words at separate strengths: <span class="mono">U + g·(S − U) + gₗ·(C − S)</span>. Higher
			lyrics guidance gives steadier pronunciation.
		</p>
	</div>

	<details class="group">
		<summary class="disclose"><h3>Sampling</h3></summary>
		<div class="table-wrap">
			<table class="sampling">
				<thead>
					<tr>
						<th></th>
						{#each stages as s (s.key)}<th scope="col">{s.label}</th>{/each}
					</tr>
				</thead>
				<tbody>
					{#each fields as f (f.key)}
						<tr>
							<th scope="row">{f.label}</th>
							{#each stages as s (s.key)}
								<td>
									<input
										type="number"
										class="mono"
										aria-label={`${s.label} ${f.label}`}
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
		<p class="hint">
			The repetition penalty divides a logit by penalty<sup>count</sup> for every time its id appears
			in the window. Music tokens run at 25 per second; the length slider caps them too.
		</p>
	</details>

	<div class="group">
		<div class="group-head">
			<h3>Sound</h3>
			<span class="readout mono">{evals} evals</span>
		</div>
		<div class="grid-2">
			<div>
				<label for="steps">Denoising steps</label>
				<input id="steps" type="number" min="1" max="200" step="1" bind:value={app.request.steps} />
			</div>
			<div>
				<label for="solver">Solver</label>
				<select id="solver" bind:value={app.request.solver}>
					{#each SOLVERS as s (s.id)}
						<option value={s.id}>{s.label}</option>
					{/each}
				</select>
			</div>
		</div>
		<p class="hint">
			{evals} network evaluations of the sound tower · {SOLVERS.find(
				(s) => s.id === app.request.solver
			)?.note}.
		</p>
	</div>

	<div class="group">
		<h3>Seeds</h3>
		<label class="check">
			<input type="checkbox" bind:checked={app.keepSeeds} />
			Keep these seeds (otherwise each run draws new ones)
		</label>
		<div class="grid-2">
			<div>
				<label for="lmseed">Music seed <span class="faint">· score and tokens</span></label>
				<div class="seed">
					<input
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
						title="New seed"
						aria-label="New music seed"
						onclick={() => (app.request.lmSeed = randomSeed())}
					>
						{@render die()}
					</button>
				</div>
			</div>
			<div>
				<label for="seed">Sound seed <span class="faint">· the take</span></label>
				<div class="seed">
					<input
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
						title="New seed"
						aria-label="New sound seed"
						onclick={() => (app.request.seed = randomSeed())}
					>
						{@render die()}
					</button>
				</div>
			</div>
		</div>
		<p class="hint">
			−1 draws a new seed. Keep the music seed of a take you like and change the sound seed for
			other takes of it.
		</p>
	</div>

	<div class="group">
		<h3>Score guard</h3>
		<div class="row guard">
			<label class="check">
				<input type="checkbox" bind:checked={app.request.scoreGuard} />
				Re-plan a broken score (no key or meter) before any music is made
			</label>
			<label class="check retries">
				retries
				<input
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
		<h3>Fast mode</h3>
		<div class="row guard">
			<label class="check">
				<input
					type="checkbox"
					checked={app.request.fast !== false}
					onchange={(e) => (app.request.fast = e.currentTarget.checked)}
				/>
				Faster GPU kernels (WebGPU · GGUF engine)
			</label>
		</div>
		<p class="hint">
			Fast mode rounds some float math differently, within yue2.cpp's own test tolerances. The same
			seeds then make a different take than yue2.cpp or Ruach Studio would. Turn it off for an exact
			match.
		</p>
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
	.group-head {
		display: flex;
		justify-content: space-between;
		align-items: center;
	}
	.readout {
		font-size: 0.72rem;
		color: var(--signal);
		padding: 2px 8px;
		border-radius: 6px;
		background: var(--signal-soft);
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
		font-family: var(--mono);
		font-weight: 500;
		font-size: 0.68rem;
		text-transform: uppercase;
		letter-spacing: 0.1em;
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
