<script lang="ts">
	import { PRESETS } from '../yue2/request';
	import { randomSeed } from '../yue2/rng';
	import type { SamplingParams } from '../yue2/sampling';
	import { SOLVERS } from '../yue2/solver';
	import { app } from './app.svelte';

	const streams = $derived(
		app.request.cfgScale === 1 &&
			(app.request.cfgLyrics === null || app.request.cfgLyrics === app.request.cfgScale)
			? 1
			: app.request.cfgLyrics !== null && app.request.cfgLyrics !== app.request.cfgScale
				? 3
				: 2
	);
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

<section class="panel pro" aria-label="Advanced settings">
	<div class="row head">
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
		<h3>Guidance</h3>
		<div class="grid-2">
			<div>
				<label for="cfg">Music (style) <span class="faint">· 1 = off</span></label>
				<input
					id="cfg"
					type="number"
					min="0.1"
					max="10"
					step="0.1"
					bind:value={app.request.cfgScale}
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
						oninput={(e) => (app.request.cfgLyrics = e.currentTarget.valueAsNumber)}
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
		<summary><h3>Sampling ▸</h3></summary>
		<table class="sampling">
			<thead>
				<tr>
					<th></th>
					{#each stages as s (s.key)}<th>{s.label}</th>{/each}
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
		<p class="hint">
			The repetition penalty divides a logit by penalty<sup>count</sup> for every time its id appears
			in the window. Music tokens run at 25 per second; the length slider caps them too.
		</p>
	</details>

	<div class="group">
		<h3>Sound</h3>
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
				<div class="row nowrap">
					<input id="lmseed" type="number" min="-1" step="1" bind:value={app.request.lmSeed} />
					<button
						type="button"
						class="ghost small"
						title="New seed"
						onclick={() => (app.request.lmSeed = randomSeed())}
					>
						🎲
					</button>
				</div>
			</div>
			<div>
				<label for="seed">Sound seed <span class="faint">· the take</span></label>
				<div class="row nowrap">
					<input id="seed" type="number" min="-1" step="1" bind:value={app.request.seed} />
					<button
						type="button"
						class="ghost small"
						title="New seed"
						onclick={() => (app.request.seed = randomSeed())}
					>
						🎲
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
		<div class="row">
			<label class="check">
				<input type="checkbox" bind:checked={app.request.scoreGuard} />
				Re-plan a broken score (no key or meter) before any music is made
			</label>
			<label class="check retries">
				retries
				<input
					type="number"
					min="0"
					max="8"
					step="1"
					bind:value={app.request.planRetries}
					disabled={!app.request.scoreGuard}
				/>
			</label>
		</div>
	</div>
</section>

<style>
	.pro {
		display: grid;
		gap: 16px;
	}
	.head {
		justify-content: space-between;
	}
	.preset {
		width: auto;
		padding: 6px 10px;
		font-size: 0.85rem;
	}
	.group {
		display: grid;
		gap: 8px;
	}
	.hint {
		margin: 0;
		font-size: 0.78rem;
		color: var(--faint);
	}
	.check {
		display: inline-flex;
		align-items: center;
		gap: 8px;
		margin: 0;
		font-weight: 500;
		color: var(--muted);
		white-space: nowrap;
	}
	.nowrap {
		flex-wrap: nowrap;
	}
	.retries input {
		width: 64px;
		padding: 4px 6px;
	}
	summary h3 {
		display: inline;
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
		padding: 4px 6px 4px 0;
	}
	.sampling td {
		padding: 3px 4px;
	}
	.sampling input {
		padding: 5px 8px;
	}
</style>
