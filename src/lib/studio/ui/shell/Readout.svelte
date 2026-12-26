<!--
	Where the song stands, how fast it is and in what key: the desk's one display. The figures are for
	the eye; they are named, not announced.
-->
<script lang="ts">
	import { kitTexts } from '../../i18n/kit';
	import { shellTexts } from '../../i18n/shell';
	import { studio } from '../../state/studio.svelte';
	import Clock from '../kit/Clock.svelte';
	import { barText, timeText } from '../kit/clock';

	const { t } = shellTexts;
	const { transport } = studio;
	const project = $derived(studio.project);
	const recording = $derived(studio.intake.recording === 'recording');
	const longest = $derived(barText(Math.max(transport.beats, 40), project.meter));
</script>

<div class={['readout', { recording }]}>
	<Clock
		label={kitTexts.t('clock.bar')}
		read={() =>
			transport.countdown === null
				? barText(transport.at, project.meter)
				: `-${transport.countdown}`}
		running={transport.playing}
		size="m"
		widest={longest.replace(/\d/g, '0')}
	/>
	<span class="time">
		<Clock
			label={kitTexts.t('clock.time')}
			read={() => timeText(transport.seconds)}
			running={transport.playing}
			widest={transport.duration >= 600 ? '00:00.0' : '0:00.0'}
		/>
	</span>
	<dl>
		<div>
			<dt class="sr-only">{t('tempo')}</dt>
			<dd>{t('bpm', { tempo: Math.round(project.tempo) })}</dd>
		</div>
		<div>
			<dt class="sr-only">{t('key')}</dt>
			<dd>{project.key}</dd>
		</div>
		<div class="meter">
			<dt class="sr-only">{t('meter')}</dt>
			<dd>{project.meter.beats}/{project.meter.unit}</dd>
		</div>
	</dl>
</div>

<style>
	.readout {
		display: flex;
		align-items: center;
		gap: 14px;
		height: 42px;
		padding: 0 14px;
		border: 1px solid var(--line);
		border-radius: 10px;
		background: var(--well);
		box-shadow: inset 0 1px 4px rgba(0, 0, 0, 0.8);
	}
	/* the red light over the door */
	.recording {
		border-color: var(--record);
	}
	.time {
		display: contents;
	}
	.time :global(.lcd) {
		color: var(--muted);
	}
	dl {
		display: grid;
		grid-template-columns: auto auto;
		column-gap: 8px;
		margin: 0;
		padding-left: 14px;
		border-left: 1px solid var(--line);
		font-family: var(--mono);
		font-size: 0.72rem;
		line-height: 1.35;
		font-variant-numeric: tabular-nums;
		white-space: nowrap;
		color: var(--muted);
	}
	dl div:first-child {
		grid-column: 1 / -1;
	}
	dd {
		margin: 0;
	}
	.meter {
		color: var(--faint);
	}
</style>
