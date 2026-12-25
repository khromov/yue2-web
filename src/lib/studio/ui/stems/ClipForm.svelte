<!-- How loud the selected clip is, and its fades: what is seldom needed, folded. -->
<script lang="ts">
	import { fixed } from '../../../i18n/i18n.svelte';
	import { commonTexts } from '../../i18n/common';
	import { stemsTexts } from '../../i18n/stems';
	import { secondsPerBeat, type Clip, type Take } from '../../model';
	import { GAIN_RANGE } from '../../state/edits';
	import { studio } from '../../state/studio.svelte';
	import { dbSpoken } from '../kit/level-text';
	import Slider from '../kit/Slider.svelte';
	import Timing from '../shared/Timing.svelte';
	import { takeNumber } from './texts';

	let { clip, take }: { clip: Clip; take: Take | null } = $props();

	const { t } = stemsTexts;
	const { t: c } = commonTexts;
	const { edits } = studio;
	const locked = $derived(!studio.canEdit);
	const seconds = $derived(clip.length * secondsPerBeat(studio.project.tempo));
	/** As long as a fade is usually wanted; longer ones by dragging it on the clip. */
	const longest = $derived(Math.max(clip.fadeIn, clip.fadeOut, Math.min(8, seconds / 2)));
	const inSeconds = (s: number) => t('clip.seconds', { seconds: fixed(s, 1) });
</script>

<div class="clip-form">
	<Slider
		label={t('clip.level')}
		value={clip.gain}
		min={GAIN_RANGE[0]}
		max={GAIN_RANGE[1]}
		step={0.5}
		rest={0}
		text={dbSpoken}
		disabled={locked}
		oninput={(db: number) => edits.setClipGain(clip.id, db)}
		onchange={() => edits.end()}
	/>
	<Slider
		label={t('clip.fadeIn')}
		value={clip.fadeIn}
		max={longest}
		step={0.05}
		rest={0}
		text={inSeconds}
		disabled={locked}
		oninput={(fadeIn: number) => edits.setClipFades(clip.id, { fadeIn })}
		onchange={() => edits.end()}
	/>
	<Slider
		label={t('clip.fadeOut')}
		value={clip.fadeOut}
		max={longest}
		step={0.05}
		rest={0}
		text={inSeconds}
		disabled={locked}
		oninput={(fadeOut: number) => edits.setClipFades(clip.id, { fadeOut })}
		onchange={() => edits.end()}
	/>
	{#if take?.assetId}
		<div class="time">
			<span>{t('clip.time')}</span>
			<Timing {take} name={c('take', { n: takeNumber(clip, take.id) })} />
		</div>
	{/if}
</div>

<style>
	.clip-form {
		display: grid;
		gap: 8px;
	}
	.time {
		display: grid;
		grid-template-columns: 1fr auto;
		align-items: center;
		gap: 6px;
		margin-top: 4px;
		font-size: 0.8rem;
		font-weight: 600;
		color: var(--muted);
	}
</style>
