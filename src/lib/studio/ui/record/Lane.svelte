<!--
	The stretch that is recorded, over the whole width: its bars, what is on the track there now, and
	while it records the sound as it comes in. A press goes to that place in the song.
-->
<script lang="ts">
	import { studio } from '../../state/studio.svelte';
	import { waveOf } from '../../state/waves.svelte';
	import { recordTexts } from '../../i18n/record';
	import { activeTake } from '../../make/takes';
	import {
		beatsPerBar,
		clipStart,
		secondsPerBeat,
		sectionStarts,
		type StemKind
	} from '../../model';
	import { RATE } from '../../audio/sound';
	import { onFrame } from '../kit/frames';
	import Waveform from '../kit/Waveform.svelte';
	import { waveGain } from '../kit/wave';
	import { sectionAt } from '../../state/edits';
	import { desk } from './desk.svelte';
	import { barNumber } from './rows';

	let {
		from,
		to,
		names,
		trackId,
		kind
	}: {
		/** Quarter notes of the song. */
		from: number;
		to: number;
		names: readonly string[];
		/** The track recorded to; null: a new one. */
		trackId: string | null;
		kind: StemKind;
	} = $props();

	const { t } = recordTexts;
	const { transport, intake } = studio;
	const p = $derived(studio.project);
	const bar = $derived(beatsPerBar(p.meter));
	const starts = $derived(sectionStarts(p));
	const share = (beat: number) => (beat - from) / (to - from);
	const bars = $derived(
		Array.from({ length: Math.ceil((to - from) / bar - 1e-6) }, (_, i) => from + i * bar)
	);
	/** Numbers that have room: every one, every second, every fourth. */
	const every = $derived([1, 2, 4, 8, 16].find((n) => bars.length / n <= 16) ?? 32);

	const there = $derived(
		(p.tracks.find((x) => x.id === trackId)?.clips ?? []).flatMap((clip) => {
			const start = clipStart(p, clip);
			const take = activeTake(clip);
			const wave = take && waveOf(p, clip, take);
			if (start === null || !wave || start >= to || start + clip.length <= from) return [];
			return { id: clip.id, start, length: clip.length, wave, gain: waveGain(clip.gain) };
		})
	);

	/** What has come in, and which of its frames lie at the lane's two ends. */
	let live = $state.raw<{
		peaks: ReturnType<typeof intake.progress>['peaks'];
		from: number;
		to: number;
	} | null>(null);
	/** Seconds into the recording where the song's beat 0 would be, for this round. */
	let zero: number | null = null;

	$effect(() => {
		if (desk.phase !== 'recording' && desk.phase !== 'coming') {
			if (desk.phase !== 'storing') live = null;
			zero = null;
			return;
		}
		const spb = secondsPerBeat(p.tempo);
		const [a, b] = [from, to];
		let last = 0;
		return onFrame((now) => {
			// an outline is copied each time: ten a second are enough for the eye
			if (now - last < 0.09) return;
			last = now;
			const { seconds, peaks } = intake.progress();
			const here = seconds - transport.beat * spb;
			// packets and frames don't come at the same moment: only another round moves it
			if (zero === null || Math.abs(here - zero) > 0.2) zero = here;
			live = { peaks, from: (zero + a * spb) * RATE, to: (zero + b * spb) * RATE };
		});
	});

	const at = $derived(transport.at);
	const inside = $derived(at >= from - 1e-6 && at <= to + 1e-6);
	const place = $derived.by(() => {
		const i = sectionAt(p, at);
		return i < 0 ? '' : t('lane.at', { bar: barNumber(at, starts[i], p.meter), section: names[i] });
	});

	function press(e: PointerEvent) {
		if (e.button !== 0 || desk.live) return;
		const box = (e.currentTarget as HTMLElement).getBoundingClientRect();
		const beat = from + ((e.clientX - box.left) / box.width) * (to - from);
		transport.seek(studio.edits.snap(Math.max(from, Math.min(to, beat)), 'beat'));
	}

	function key(e: KeyboardEvent) {
		if (desk.live || e.metaKey || e.ctrlKey || e.altKey) return;
		const by = {
			ArrowLeft: -(4 / p.meter.unit),
			ArrowRight: 4 / p.meter.unit,
			PageUp: bar,
			PageDown: -bar
		}[e.key];
		const next = e.key === 'Home' ? from : e.key === 'End' ? to : by ? at + by : null;
		if (next === null) return;
		e.preventDefault();
		transport.seek(studio.edits.snap(Math.max(from, Math.min(to, next)), 'beat'));
	}
</script>

<div
	class={['lane', { live: desk.live }]}
	data-stem={kind}
	role="slider"
	tabindex="0"
	aria-label={t('lane.label')}
	aria-valuemin={Math.round(from)}
	aria-valuemax={Math.round(to)}
	aria-valuenow={Math.round(Math.max(from, Math.min(to, at)))}
	aria-valuetext={place}
	onpointerdown={press}
	onkeydown={key}
>
	<div class="bars" aria-hidden="true">
		{#each bars as b, i (b)}
			<span style:left="{100 * share(b)}%" class={{ strong: i % every === 0 }}>
				{#if i % every === 0}{barNumber(b, starts[sectionAt(p, b)] ?? 0, p.meter)}{/if}
			</span>
		{/each}
	</div>
	<div class="sound">
		{#if live}
			<!-- only what has been: past it there is no sound yet, not silence -->
			<div class="come" style:clip-path="inset(0 {100 * (1 - Math.min(1, share(at)))}% 0 0)">
				<Waveform peaks={live.peaks} from={live.from} to={live.to} />
			</div>
		{:else}
			{#each there as c (c.id)}
				<div
					class="clip"
					style:left="{100 * share(c.start)}%"
					style:width="{(100 * c.length) / (to - from)}%"
				>
					<Waveform
						peaks={studio.waves.of(c.wave.assetId)}
						from={c.wave.from}
						to={c.wave.to}
						gain={c.gain}
					/>
				</div>
			{/each}
		{/if}
	</div>
	{#if inside}<i class="head" style:left="{100 * share(at)}%"></i>{/if}
</div>

<style>
	.lane {
		position: relative;
		height: var(--lane);
		overflow: hidden;
		border-top: 1px solid var(--line);
		background: var(--well);
		cursor: text;
		touch-action: none;
	}
	.lane:focus-visible {
		outline-offset: -2px;
	}
	.bars span {
		position: absolute;
		top: 14px;
		bottom: 0;
		width: 0;
		border-left: 1px solid var(--line);
		font-family: var(--mono);
		font-size: 0.68rem;
		line-height: 1;
		color: var(--faint);
	}
	.bars .strong {
		top: 0;
		padding: 5px 0 0 5px;
		border-left-color: var(--line-2);
	}
	.sound {
		position: absolute;
		inset: 20px 0 5px;
		color: var(--stem);
	}
	.live .sound {
		color: var(--record);
	}
	.come {
		height: 100%;
	}
	.clip {
		position: absolute;
		inset: 0 auto 0 0;
		opacity: 0.75;
		overflow: hidden;
	}
	.head {
		position: absolute;
		top: 0;
		bottom: 0;
		width: 2px;
		background: var(--signal);
	}
</style>
