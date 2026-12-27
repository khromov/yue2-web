<!--
	How long the sound is under way, from the computer to the ear and through the microphone back:
	measured with six short sounds, or set by hand. Every take from then on is moved by as much.
-->
<script lang="ts">
	import { studio } from '../../state/studio.svelte';
	import { errorText } from '../../state/texts';
	import { recordTexts } from '../../i18n/record';
	import { commonTexts } from '../../i18n/common';
	import Dialog from '../kit/Dialog.svelte';
	import Icon from '../kit/Icon.svelte';
	import ProgressBar from '../kit/ProgressBar.svelte';
	import Slider from '../kit/Slider.svelte';
	import { desk } from './desk.svelte';

	const { t } = recordTexts;
	const { t: c } = commonTexts;
	const { intake } = studio;
	type Outcome = 'none' | 'found' | 'missed';
	let outcome = $state<Outcome>('none');
	let elapsed = $state(0);
	/** Seconds the measurement takes: six sounds and a moment before and after (audio/recorder.ts). */
	const TAKES = 3.6;
	const ms = $derived(Math.round(intake.latency * 1000));

	async function measure() {
		outcome = 'none';
		elapsed = 0;
		const began = performance.now();
		const timer = setInterval(() => (elapsed = (performance.now() - began) / 1000), 100);
		const found = await intake.calibrate();
		clearInterval(timer);
		outcome = found ? 'found' : 'missed';
	}
</script>

<Dialog
	title={t('delay.title')}
	bind:open={desk.measuring}
	locked={intake.calibrating}
	onclose={() => (outcome = 'none')}
>
	<p class="why">{t('delay.why')}</p>
	<ol>
		<li><Icon name="solo" size={20} /><span>{t('delay.step1')}</span></li>
		<li><Icon name="sound" size={20} /><span>{t('delay.step2')}</span></li>
		<li><Icon name="microphone" size={20} /><span>{t('delay.step3')}</span></li>
	</ol>

	<div class="state" role="status">
		{#if intake.calibrating}
			<ProgressBar label={t('delay.listening')} value={Math.min(1, elapsed / TAKES)} text="" />
		{:else if outcome === 'found'}
			<p class="found"><Icon name="check" size={18} />{t('delay.found', { ms })}</p>
		{:else if outcome === 'missed'}
			<p class="missed">
				<Icon name="warning" size={18} />
				<span>{intake.problem ? errorText(intake.problem) : t('delay.missed')}</span>
			</p>
		{/if}
	</div>

	<div class="hand">
		<Slider
			label={t('delay.byHand')}
			value={ms}
			min={0}
			max={300}
			step={1}
			text={(v: number) => t('ms', { ms: v })}
			note={t('delay.byHandNote')}
			disabled={intake.calibrating || intake.recording !== 'armed'}
			onchange={(v: number) => intake.setLatency(v / 1000)}
		/>
		{#if intake.calibrated}
			<button type="button" class="ghost small" onclick={() => intake.setLatency(null)}>
				{t('delay.forget')}
			</button>
		{/if}
	</div>

	{#snippet actions()}
		<button
			type="button"
			disabled={intake.calibrating}
			class={{ primary: outcome === 'found' }}
			onclick={() => (desk.measuring = false)}
		>
			{c('done')}
		</button>
		<button
			type="button"
			class={{ primary: outcome !== 'found' }}
			disabled={intake.calibrating || intake.recording !== 'armed'}
			onclick={measure}
		>
			{outcome === 'none' ? t('delay.play') : t('delay.playAgain')}
		</button>
	{/snippet}
</Dialog>

<style>
	.why {
		color: var(--muted);
	}
	ol {
		display: grid;
		gap: 10px;
		margin: 16px 0;
		padding: 0;
		list-style: none;
	}
	li {
		display: flex;
		gap: 12px;
	}
	li > :global(svg) {
		margin-top: 1px;
		color: var(--muted);
	}
	.state {
		min-height: 46px;
	}
	.found,
	.missed {
		display: flex;
		gap: 10px;
		font-weight: 550;
	}
	.found > :global(svg) {
		margin-top: 2px;
		color: var(--signal);
	}
	.missed > :global(svg) {
		margin-top: 2px;
		color: var(--warn);
	}
	.hand {
		margin-top: 6px;
		padding-top: 16px;
		border-top: 1px solid var(--line);
	}
	.hand button {
		margin: 6px 0 0 -9px;
	}
</style>
