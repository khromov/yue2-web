<!-- What holds for the whole song: its style, tempo, meter and key, and how closely it keeps to them. -->
<script lang="ts">
	import { songTexts } from '../../i18n/song';
	import type { Meter } from '../../model';
	import { studio } from '../../state/studio.svelte';
	import { TEMPO_RANGE } from '../../theory/check';
	import Stepper from '../kit/Stepper.svelte';
	import ChordPlay from './ChordPlay.svelte';
	import KeyPopover from './KeyPopover.svelte';
	import StrengthPopover from './StrengthPopover.svelte';
	import StyleField from './StyleField.svelte';

	const { t } = songTexts;
	const id = $props.id();

	const METERS = ['4/4', '3/4', '6/8', '2/4', '5/4', '7/8', '12/8'];
	const meter = $derived(`${studio.project.meter.beats}/${studio.project.meter.unit}`);

	function setMeter(text: string) {
		const [beats, unit] = text.split('/').map(Number);
		studio.edits.setMeter({ beats, unit } as Meter);
	}
</script>

<header class="head">
	<StyleField />
	<div class="row">
		<div class="field" data-song="tempo">
			<span class="label" aria-hidden="true">{t('tempo')}</span>
			<Stepper
				label={t('tempo')}
				value={studio.project.tempo}
				min={TEMPO_RANGE[0]}
				max={TEMPO_RANGE[1]}
				unit={t('unit.bpm')}
				disabled={!studio.canEdit}
				onchange={(v: number) => studio.edits.setTempo(v)}
			/>
		</div>
		<div class="field">
			<label for="{id}-meter">{t('meter')}</label>
			<select
				id="{id}-meter"
				value={meter}
				disabled={!studio.canEdit}
				aria-describedby={meter === '4/4' ? undefined : `${id}-note`}
				onchange={(e) => setMeter(e.currentTarget.value)}
			>
				{#each METERS.includes(meter) ? METERS : [meter, ...METERS] as m (m)}
					<option value={m}>{m}</option>
				{/each}
			</select>
		</div>
		<div class="field">
			<span class="label" aria-hidden="true">{t('key.title')}</span>
			<KeyPopover />
		</div>
		<div class="field">
			<span class="label" aria-hidden="true">{t('strength.title')}</span>
			<StrengthPopover />
		</div>
		<div class="field last"><ChordPlay /></div>
	</div>
	{#if meter !== '4/4'}<p class="hint" id="{id}-note">{t('meter.note')}</p>{/if}
</header>

<style>
	.head {
		display: grid;
		gap: 12px;
		padding: 14px 16px 14px;
		border: 1px solid var(--line);
		border-radius: var(--desk-radius);
		background: var(--panel);
		box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.045);
	}
	.row {
		display: flex;
		align-items: flex-end;
		flex-wrap: wrap;
		gap: 12px 18px;
	}
	.field {
		min-width: 0;
	}
	.field .label,
	.field label {
		margin-bottom: 5px;
		font-size: 0.76rem;
	}
	.last {
		margin-left: auto;
	}
	select {
		width: 76px;
		height: var(--control);
		padding: 0 28px 0 11px;
		border-radius: var(--key-radius);
		box-shadow: none;
		font-family: var(--mono);
		font-size: 0.86rem;
	}
	.hint {
		margin: 0;
	}
	@media (max-width: 1240px) {
		.row {
			column-gap: 12px;
		}
		.row :global(.stepper .unit) {
			display: none;
		}
	}
</style>
