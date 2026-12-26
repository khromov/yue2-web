<!--
	The microphone: which one, how loud it comes in, in words, and what the sound's way through the
	computer takes. Nothing here asks for it: that is the big key's.
-->
<script lang="ts">
	import { onMount } from 'svelte';
	import { gainToDb } from '../../audio/sound';
	import { studio } from '../../state/studio.svelte';
	import { errorText } from '../../state/texts';
	import { commonTexts } from '../../i18n/common';
	import { recordTexts } from '../../i18n/record';
	import Icon from '../kit/Icon.svelte';
	import IconButton from '../kit/IconButton.svelte';
	import LevelMeter from '../kit/LevelMeter.svelte';
	import { dbShort } from '../kit/level-text';
	import { desk } from './desk.svelte';
	import { Loudness, type Verdict } from './loudness';

	const { t } = recordTexts;
	const { t: c } = commonTexts;
	const { intake, setup } = studio;

	// once, whatever it reads: its end lets the microphone go
	onMount(() => intake.show());

	const open = $derived(intake.input !== null);
	const known = $derived(setup.values.input.deviceId !== '');
	/** Those the rest of the tab shows are none of the microphone's. */
	const problem = $derived(intake.problem?.code.startsWith('mic-') ? intake.problem : null);
	const kept = $derived(problem?.code === 'mic-lost' && !!intake.last);

	/** Another one each time the microphone is turned on: it begins with nothing heard. */
	const loudness = $derived(open ? new Loudness() : null);
	let verdict = $derived<Verdict>(loudness?.verdict ?? 'silent');
	let peak = $derived(loudness?.peak ?? 0);
	let told = 0;

	/** The only one who asks for the level: it is that since the last question. */
	function read() {
		const level = intake.level();
		if (!loudness) return level;
		const now = performance.now() / 1000;
		loudness.add(level.peak, now);
		// the words follow at a pace they can be read at
		if (now - told > 0.25) {
			told = now;
			verdict = loudness.verdict;
			peak = loudness.peak;
		}
		return level;
	}

	const inputName = (label: string, i: number) => label || t('mic.unnamed', { n: i + 1 });
</script>

<section>
	<header>
		<h2>{t('mic.title')}</h2>
		{#if desk.live}
			<span class="lit"><Icon name="microphone" /></span>
		{:else if open}
			<IconButton icon="microphone" label={t('mic.on')} pressed onclick={() => intake.close()} />
		{:else if known && !problem}
			<button
				type="button"
				class="small"
				disabled={desk.phase === 'opening'}
				onclick={() => intake.open()}
			>
				{t('mic.turnOn')}
			</button>
		{/if}
	</header>

	{#if problem}
		<div class="problem" role="alert">
			<Icon name="error" size={18} />
			<div>
				<p>{errorText(problem)}</p>
				{#if kept}<p class="more">{t('mic.kept')}</p>{/if}
				{#if problem.code === 'mic-denied'}<p class="more">{t('mic.allowHow')}</p>{/if}
				{#if problem.ways.includes('retry')}
					<button type="button" class="small" onclick={() => intake.open()}>{c('tryAgain')}</button>
				{/if}
			</div>
		</div>
	{/if}

	{#if open}
		<label class="sr-only" for="record-input">{t('mic.which')}</label>
		<select
			id="record-input"
			value={intake.input?.deviceId}
			disabled={desk.live}
			onchange={(e) => intake.open(e.currentTarget.value)}
		>
			{#each intake.inputs as input, i (input.deviceId)}
				<option value={input.deviceId}>{inputName(input.label, i)}</option>
			{/each}
		</select>
		<div class="meter"><LevelMeter {read} running={open} lying floor={-54} /></div>
		<p class="verdict {verdict}" role={desk.live ? undefined : 'status'}>
			{#if verdict === 'loud'}<Icon name="warning" size={15} />{/if}
			<strong>{t(`level.${verdict}`)}</strong>
			<span class="do">{t(`level.${verdict}Do`)}</span>
			<span class="end"></span>
			<!-- for the eye: a figure that never rests would be read out all the time -->
			<span class="mono db" aria-hidden="true">{dbShort(gainToDb(peak))} dB</span>
		</p>
		<div class="delay">
			<span>
				{t('delay.label')}
				<!-- the browser's guess changes with what plays: no figure to go by -->
				{#if intake.calibrated}
					<span class="mono">{t('ms', { ms: Math.round(intake.latency * 1000) })}</span>
				{:else}
					<small>{t('delay.guessed')}</small>
				{/if}
			</span>
			<button
				type="button"
				class="small"
				disabled={desk.live}
				onclick={() => (desk.measuring = true)}
			>
				{intake.calibrated ? t('delay.again') : t('delay.measure')}
			</button>
		</div>
	{:else if !problem}
		<p class="closed">{known ? t('mic.closed') : t('mic.asks')}</p>
	{/if}

	<p class="advice"><Icon name="solo" size={18} /><span>{t('mic.wired')}</span></p>
</section>

<style>
	header {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 10px;
		min-height: 32px;
		margin-bottom: 8px;
	}
	.lit {
		padding: 7px;
		color: var(--record);
	}
	select {
		height: 36px;
		padding: 0 32px 0 11px;
		font-size: 0.84rem;
	}
	.meter {
		height: 12px;
		margin-top: 12px;
	}
	.meter :global(.meter) {
		height: 12px;
	}
	.verdict {
		display: flex;
		align-items: baseline;
		gap: 7px;
		min-height: 2.9em;
		margin-top: 9px;
		font-size: 0.8rem;
		line-height: 1.45;
		color: var(--muted);
	}
	.verdict > :global(svg) {
		align-self: flex-start;
		margin-top: 2px;
	}
	.verdict strong {
		flex: none;
		font-weight: 650;
		color: var(--text);
	}
	.end {
		flex: 1;
	}
	.db {
		flex: none;
		font-size: 0.74rem;
		color: var(--faint);
	}
	.loud strong,
	.loud > :global(svg) {
		color: var(--warn);
	}
	.good strong {
		color: var(--signal);
	}
	.delay {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 10px;
		padding-top: 10px;
		border-top: 1px solid var(--line);
		font-size: 0.8rem;
		color: var(--muted);
	}
	.delay .mono {
		margin: 0 4px;
		color: var(--text);
	}
	small {
		font-size: 0.74rem;
		color: var(--faint);
	}
	.closed {
		font-size: 0.84rem;
		line-height: 1.5;
		color: var(--muted);
	}
	.advice {
		display: flex;
		gap: 9px;
		margin-top: 12px;
		padding-top: 12px;
		border-top: 1px solid var(--line);
		font-size: 0.78rem;
		line-height: 1.5;
		color: var(--faint);
	}
	.problem {
		display: flex;
		gap: 10px;
		padding: 11px 12px;
		border: 1px solid rgba(255, 111, 111, 0.4);
		border-radius: 10px;
		font-size: 0.82rem;
		line-height: 1.5;
	}
	.problem > :global(svg) {
		margin-top: 1px;
		color: var(--err);
	}
	.problem button {
		margin-top: 9px;
	}
	.more {
		margin-top: 5px;
		color: var(--muted);
	}
</style>
