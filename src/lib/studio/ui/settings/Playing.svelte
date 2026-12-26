<!-- The microphone and its delay, and what sounds along while the song plays. -->
<script lang="ts">
	import { onMount } from 'svelte';
	import { formatNumber } from '../../../i18n/i18n.svelte';
	import { commonTexts } from '../../i18n/common';
	import { settingsTexts } from '../../i18n/settings';
	import { defaultStudioSettings, GUIDE_MODES, latencyOf } from '../../state/settings';
	import { studio } from '../../state/studio.svelte';
	import { errorText } from '../../state/texts';
	import Icon from '../kit/Icon.svelte';
	import LevelMeter from '../kit/LevelMeter.svelte';
	import Segmented from '../kit/Segmented.svelte';
	import Slider from '../kit/Slider.svelte';
	import Stepper from '../kit/Stepper.svelte';
	import { toasts } from '../kit/toast-list.svelte';
	import Group from './Group.svelte';
	import Row from './Row.svelte';
	import type { Shelf } from './shelf.svelte';
	import Toggle from './Toggle.svelte';
	import Voices from './Voices.svelte';

	const { t } = settingsTexts;
	const { setup, intake } = studio;

	let { shelf }: { shelf: Shelf } = $props();

	const { countIn, preRoll, metronome, guide, voice } = defaultStudioSettings();
	const now = $derived(setup.values);
	const changed = $derived(
		now.countIn !== countIn ||
			now.preRoll !== preRoll ||
			now.metronome.on !== metronome.on ||
			now.metronome.level !== metronome.level ||
			now.guide !== guide ||
			now.voice.on !== voice.on ||
			now.voice.way !== voice.way ||
			now.voice.level !== voice.level ||
			now.input.monitor
	);
	function reset() {
		intake.setMonitor(false);
		studio.reader.set(voice);
		setup.set({ countIn, preRoll, metronome, guide });
	}

	const on = $derived(intake.input !== null);
	const recording = $derived(
		intake.recording === 'recording' || intake.recording === 'storing' || intake.calibrating
	);
	/** Before the microphone was allowed, the browser lists inputs without ids. */
	const inputs = $derived(intake.inputs.filter((i) => i.deviceId));
	const wanted = $derived(now.input.deviceId);
	const measured = $derived(latencyOf(now, intake.input?.deviceId ?? wanted));
	const ms = (seconds: number) => Math.round(seconds * 1000);

	async function choose(deviceId: string) {
		if (on) await intake.open(deviceId);
		else setup.set({ input: { ...now.input, deviceId } });
	}

	async function measure() {
		const heard = await intake.calibrate();
		if (heard)
			toasts.show({ text: () => t('playing.measured', { ms: ms(intake.latency) }), key: 'delay' });
		else if (!intake.problem)
			toasts.show({ tone: 'warning', text: () => t('playing.notHeard'), key: 'delay' });
	}

	onMount(() => {
		void intake.lookForInputs();
		// its end lets the microphone go
		return intake.show();
	});

	const BARS = [0, 1, 2, 4];
	const bars = (now: number) =>
		// what another tab set and isn't among the usual ones is shown as well
		[...new Set([...BARS, now])]
			.sort((a, b) => a - b)
			.map((n) => ({ value: n, label: n === 0 ? t('playing.none') : formatNumber(n) }));
	const GUIDES = {
		auto: 'playing.guideAuto',
		on: 'playing.guideOn',
		off: 'playing.guideOff'
	} as const;
</script>

<Group id="playing" {changed} onreset={reset}>
	<Row
		label={t('playing.input')}
		text={t('playing.inputText')}
		words="input device audio interface"
		control="settings-input"
	>
		{#snippet more()}
			{#if !inputs.length && !intake.problem}<p>{t('playing.inputAsk')}</p>{/if}
			{#if intake.problem}
				<p class="warn" role="alert"><Icon name="error" size={16} />{errorText(intake.problem)}</p>
			{/if}
		{/snippet}
		{#if on}
			<div class="meter" role="img" aria-label={t('playing.level')}>
				<LevelMeter
					read={() => intake.level()}
					running={on}
					lying
					overs
					name={t('playing.input')}
				/>
			</div>
		{/if}
		<select
			id="settings-input"
			autocomplete="off"
			aria-describedby="settings-input-text"
			value={wanted}
			disabled={recording}
			onchange={(e) => choose(e.currentTarget.value)}
		>
			<option value="">{t('playing.inputUsual')}</option>
			{#each inputs as input, i (input.deviceId)}
				<option value={input.deviceId}>
					{input.label || t('playing.inputNamed', { n: i + 1 })}
				</option>
			{/each}
			{#if wanted && !inputs.some((i) => i.deviceId === wanted)}
				<option value={wanted}>{t('playing.inputGone')}</option>
			{/if}
		</select>
		{#if on}
			<button type="button" class="small" disabled={recording} onclick={() => intake.close()}>
				{t('playing.turnOff')}
			</button>
		{:else}
			<button
				type="button"
				class="small"
				disabled={intake.recording === 'opening'}
				onclick={() => intake.open()}
			>
				{t('playing.turnOn')}
			</button>
		{/if}
	</Row>

	<Row label={t('playing.delay')} text={t('playing.delayText')} words="latency ms calibrate">
		{#snippet more()}
			<p class="state">
				{#if on}
					{t(intake.calibrated ? 'playing.delayMeasured' : 'playing.delayGuess')}.
					{t('playing.measureText')}
				{:else if measured === null}
					{t('playing.delayClosed')}
				{:else}
					{t('playing.delayMeasured')}.
				{/if}
			</p>
		{/snippet}
		{#if on}
			{#if intake.calibrated}
				<button
					type="button"
					class="ghost small"
					disabled={recording}
					onclick={() => intake.setLatency(null)}
				>
					{t('playing.forget')}
				</button>
			{/if}
			<Stepper
				label={t('playing.delay')}
				value={ms(intake.latency)}
				min={0}
				max={1000}
				unit="ms"
				disabled={recording}
				onchange={(v: number) => intake.setLatency(v / 1000)}
			/>
			<button type="button" class="small" disabled={recording} onclick={measure}>
				{t(intake.calibrating ? 'playing.measuring' : 'playing.measure')}
			</button>
		{:else if measured !== null}
			<span class="mono">{formatNumber(ms(measured))} ms</span>
		{/if}
	</Row>

	<Row label={t('playing.monitor')} text={t('playing.monitorText')} control="settings-monitor">
		<Toggle
			id="settings-monitor"
			checked={now.input.monitor}
			onchange={(v: boolean) => intake.setMonitor(v)}
		/>
	</Row>

	<Row label={t('playing.countIn')} text={t('playing.countInText')}>
		<Segmented
			label={t('playing.countIn')}
			options={bars(now.countIn)}
			bind:value={() => now.countIn, (countIn) => setup.set({ countIn })}
		/>
	</Row>
	<Row label={t('playing.preRoll')} text={t('playing.preRollText')} words="pre-roll">
		<Segmented
			label={t('playing.preRoll')}
			options={bars(now.preRoll)}
			bind:value={() => now.preRoll, (preRoll) => setup.set({ preRoll })}
		/>
	</Row>
	<Row
		label={t('playing.click')}
		text={t('playing.clickText')}
		words="click {t('playing.clickLevel')}"
		control="settings-click"
	>
		<div class="click">
			<Slider
				label={t('playing.clickLevel')}
				value={now.metronome.level}
				rest={metronome.level}
				text={(v: number) => `${Math.round(v * 100)} %`}
				onchange={(level: number) => studio.transport.setMetronome(now.metronome.on, level)}
			/>
		</div>
		<Toggle
			id="settings-click"
			checked={now.metronome.on}
			onchange={(v: boolean) => studio.transport.setMetronome(v)}
		/>
	</Row>
	<Row label={t('playing.guide')} text={t('playing.guideText')} words={commonTexts.t('play')}>
		<Segmented
			label={t('playing.guide')}
			options={GUIDE_MODES.map((mode) => ({ value: mode, label: t(GUIDES[mode]) }))}
			bind:value={() => now.guide, (mode) => studio.transport.setGuide(mode)}
		/>
	</Row>
	<Voices {shelf} />
</Group>

<style>
	select {
		width: 230px;
		padding: 5px 34px 5px 11px;
		font-size: 0.84rem;
	}
	.meter {
		width: 110px;
	}
	.click {
		width: 200px;
		margin-right: 10px;
	}
	.warn {
		display: flex;
		gap: 8px;
		color: var(--err);
	}
	.warn :global(svg) {
		margin-top: 2px;
	}
	.state {
		color: var(--faint);
	}
	.state::first-letter {
		text-transform: uppercase;
	}
	.mono {
		font-size: 0.86rem;
	}
</style>
