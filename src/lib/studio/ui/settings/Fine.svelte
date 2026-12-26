<!-- How the music is drawn and the sound is worked out: for whoever knows, or wants to find out. -->
<script lang="ts">
	import { external, fixed, formatNumber } from '../../../i18n/i18n.svelte';
	import { FRAME_RATE } from '../../../yue2/constants';
	import { randomSeed } from '../../../yue2/rng';
	import { SOLVERS, type Solver } from '../../../yue2/solver';
	import { settingsTexts } from '../../i18n/settings';
	import {
		defaultStudioSettings,
		isSeed,
		SAMPLING_RANGE,
		STEPS_RANGE,
		type Sampling
	} from '../../state/settings';
	import { studio } from '../../state/studio.svelte';
	import Segmented from '../kit/Segmented.svelte';
	import Slider from '../kit/Slider.svelte';
	import Group from './Group.svelte';
	import Row from './Row.svelte';
	import Toggle from './Toggle.svelte';

	const { t } = settingsTexts;
	const { setup } = studio;

	const { steps, fast, solver: solverId, sampling } = defaultStudioSettings();
	const usual = { steps, fast, solver: solverId, sampling, seed: null };
	const now = $derived(setup.values);
	/** A server may stop earlier than the slider goes. */
	const most = $derived(setup.place === 'server' ? (setup.server?.maxSteps ?? null) : null);

	const solver = $derived(SOLVERS.find((s) => s.id === now.solver)!);

	const DIALS = [
		{ key: 'temperature', name: 'temperature', step: 0.01, text: (v) => fixed(v, 2) },
		{ key: 'topP', name: 'topP', step: 0.01, text: (v) => fixed(v, 2) },
		{ key: 'topK', name: 'topK', step: 1, text: (v) => formatNumber(v) },
		{ key: 'repetitionPenalty', name: 'repetition', step: 0.01, text: (v) => fixed(v, 2) },
		{
			key: 'penaltyWindow',
			name: 'window',
			step: 1,
			text: (v) => t('fine.seconds', { value: fixed(v / FRAME_RATE, 2) })
		}
	] as const satisfies readonly {
		key: keyof Sampling;
		name: string;
		step: number;
		text: (v: number) => string;
	}[];

	const changed = $derived(
		now.steps !== steps ||
			now.fast !== fast ||
			now.solver !== solverId ||
			now.seed !== null ||
			DIALS.some(({ key }) => now.sampling[key] !== sampling[key])
	);
	const keeps = $derived(now.seed !== null);
	function typed(field: HTMLInputElement) {
		const seed = Number(field.value.replace(/\s/g, ''));
		if (field.value.trim() && isSeed(seed)) setup.set({ seed });
		// what isn't a seed goes back to the one before
		field.value = String(now.seed);
	}
</script>

<Group id="fine" {changed} onreset={() => setup.set(usual)}>
	<Row label={t('fine.steps')} text={t('fine.stepsText')} words="denoising NAR sound">
		{#snippet more()}
			{#if most !== null && most < now.steps}
				<p class="warn">{t('fine.stepsServer', { count: most })}</p>
			{/if}
		{/snippet}
		<div class="steps">
			<Slider
				label={t('fine.steps')}
				value={now.steps}
				min={STEPS_RANGE[0]}
				max={STEPS_RANGE[1]}
				step={1}
				rest={steps}
				onchange={(v: number) => setup.set({ steps: v })}
			/>
		</div>
	</Row>
	<Row
		label={t('fine.fast')}
		text={t('fine.fastText')}
		words="kernels exact"
		control="settings-fast"
	>
		<Toggle
			id="settings-fast"
			checked={now.fast}
			onchange={(on: boolean) => setup.set({ fast: on })}
		/>
	</Row>
	<Row
		label={t('fine.solver')}
		text={solver.evalsPerStep > 1
			? `${t('fine.solverText')} ${t('fine.twice')}`
			: t('fine.solverText')}
		words="ODE {SOLVERS.map((s) => s.label).join(' ')}"
		control="settings-solver"
	>
		<select
			id="settings-solver"
			autocomplete="off"
			aria-describedby="settings-solver-text"
			value={now.solver}
			onchange={(e) => setup.set({ solver: e.currentTarget.value as Solver })}
		>
			{#each SOLVERS as s (s.id)}
				<option value={s.id}>{external(s.label)} · {external(s.note)}</option>
			{/each}
		</select>
	</Row>
	<Row
		label={t('fine.sampling')}
		text={t('fine.samplingText')}
		words={DIALS.map((d) => t(`fine.${d.name}`)).join(' ')}
		wide
	>
		<div class="dials">
			{#each DIALS as { key, name, step, text } (key)}
				<Slider
					label={t(`fine.${name}`)}
					value={now.sampling[key]}
					min={SAMPLING_RANGE[key][0]}
					max={SAMPLING_RANGE[key][1]}
					{step}
					rest={sampling[key]}
					{text}
					note={t(`fine.${name}Text`)}
					onchange={(v: number) => setup.set({ sampling: { ...now.sampling, [key]: v } })}
				/>
			{/each}
		</div>
	</Row>
	<Row label={t('fine.seed')} text={t('fine.seedText')} words="random seed lm_seed">
		<Segmented
			label={t('fine.seed')}
			options={[
				{ value: 'new', label: t('fine.seedNew') },
				{ value: 'kept', label: t('fine.seedKept') }
			]}
			bind:value={
				() => (keeps ? 'kept' : 'new'),
				(way) => setup.set({ seed: way === 'kept' ? randomSeed() : null })
			}
		/>
		{#if keeps}
			<input
				type="text"
				inputmode="numeric"
				class="seed mono"
				autocomplete="off"
				aria-label={t('fine.seed')}
				value={now.seed}
				onchange={(e) => typed(e.currentTarget)}
			/>
			<button type="button" class="small" onclick={() => setup.set({ seed: randomSeed() })}>
				{t('fine.seedDraw')}
			</button>
		{/if}
	</Row>
</Group>

<style>
	.dials {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 22px 32px;
	}
	.steps {
		width: 300px;
	}
	/* its name is the row's */
	.steps :global(label) {
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip-path: inset(50%);
	}
	.steps :global(output) {
		margin-left: auto;
	}
	select {
		width: auto;
		max-width: 340px;
		padding: 5px 34px 5px 11px;
		font-size: 0.84rem;
	}
	.seed {
		width: 150px;
		padding: 6px 10px;
		font-size: 0.82rem;
	}
	.warn {
		color: var(--warn);
	}
	@container settings (max-width: 620px) {
		.dials {
			grid-template-columns: 1fr;
		}
	}
</style>
