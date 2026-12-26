<!-- One take of the clip that is open: who it is from and how it came out, under the clip it is for. -->
<script lang="ts">
	import { commonTexts } from '../../i18n/common';
	import { stemsTexts } from '../../i18n/stems';
	import { secondsPerBeat, type Take, type Track } from '../../model';
	import { studio } from '../../state/studio.svelte';
	import { waveOf } from '../../state/waves.svelte';
	import Icon from '../kit/Icon.svelte';
	import IconButton from '../kit/IconButton.svelte';
	import { findingsOf, findingText, GOOD } from '../shared/findings';
	import { drawLane, laneColours, liftOf, noteBoxes, pictureGain, type LaneColours } from './draw';
	import type { PlacedClip } from './placed';
	import { stemsView } from './stems-view.svelte';
	import { originText, whenText } from './texts';
	import type { TakeSteps } from './take-steps.svelte';

	let {
		track,
		placed,
		take,
		number,
		tempo,
		steps
	}: {
		track: Track;
		placed: PlacedClip;
		take: Take;
		/** From 1. */
		number: number;
		tempo: number;
		steps: TakeSteps;
	} = $props();

	const { t } = stemsTexts;
	const { t: c } = commonTexts;

	const clip = $derived(placed.clip);
	const plays = $derived(steps.of(clip) === take.id);
	const findings = $derived(findingsOf(studio.project, track, clip, take));
	const alone = $derived(
		studio.transport.audition?.type === 'take' &&
			studio.transport.audition.alone &&
			studio.transport.audition.takeId === take.id
	);
	const words = $derived(
		[
			c('take', { n: number }),
			originText(take),
			whenText(take.createdAt),
			...findings.map(findingText)
		].join(', ')
	);

	// ------------------------------------------------------------------------------ in its place

	const time = $derived(stemsView.time);
	const from = $derived(placed.from * time.scale - stemsView.offset);
	const to = $derived(placed.to * time.scale - stemsView.offset);
	/** The words stand beside the picture where there is room, else on it. */
	const beside = $derived.by(() => {
		const room = 190;
		// two below each other, and more beside them as far as there is room; the worst come first
		const most = (space: number) => 2 * Math.max(1, Math.floor(space / room));
		const [after, before] = [time.width - Math.max(to, 0), Math.min(from, time.width)];
		if (after > room)
			return { side: 'after', at: Math.max(to, 0) + 12, most: most(after) } as const;
		if (before > room)
			return { side: 'before', at: time.width - before + 12, most: most(before) } as const;
		return { side: 'on', at: Math.max(from, 0) + 8, most: 2 } as const;
	});

	const HEIGHT = 46;
	let colours: LaneColours | null = null;

	function picture(canvas: HTMLCanvasElement) {
		const dpr = devicePixelRatio || 1;
		const [w, h] = [Math.round(time.width * dpr), HEIGHT * dpr];
		if (!w) return;
		if (canvas.width !== w || canvas.height !== h) [canvas.width, canvas.height] = [w, h];
		const ctx = canvas.getContext('2d');
		if (!ctx) return;
		const wave = waveOf({ tempo }, clip, take);
		// all takes of a clip alike, so that a quieter one looks it
		const lift = liftOf(clip.takes.map((x) => studio.waves.of(x.assetId)));
		drawLane(
			ctx,
			{ width: time.width, height: HEIGHT, dpr, top: 2 },
			[],
			[
				{
					x: from,
					width: to - from,
					peaks: wave && studio.waves.of(wave.assetId),
					from: wave?.from ?? 0,
					to: wave?.to ?? 0,
					gain: pictureGain(clip) * lift,
					notes: wave ? null : noteBoxes(take.notes, clip, take, tempo),
					fadeIn: (clip.fadeIn / secondsPerBeat(tempo)) * time.scale,
					fadeOut: (clip.fadeOut / secondsPerBeat(tempo)) * time.scale,
					lit: plays,
					silent: false,
					dim: !plays
				}
			],
			(colours ??= laneColours(canvas))
		);
	}
</script>

<div class={['take', { plays }]}>
	<div class="head">
		<IconButton
			size="s"
			icon={alone ? 'stop' : 'play'}
			label={alone ? t('take.stop', { n: number }) : t('take.alone', { n: number })}
			pressed={alone}
			onclick={() => void studio.transport.listen({ type: 'take', takeId: take.id, alone: true })}
		/>
		<button
			type="button"
			class="choose"
			aria-pressed={plays}
			aria-label={words}
			title={`${originText(take)}, ${whenText(take.createdAt)}`}
			disabled={!studio.canEdit}
			onclick={() => void steps.take(clip.id, take.id)}
		>
			<b>{c('take', { n: number })}</b>
			<small>{originText(take)}</small>
		</button>
		<IconButton
			size="s"
			icon={take.kept ? 'kept' : 'keep'}
			label={take.kept ? t('take.kept', { n: number }) : t('take.keep', { n: number })}
			disabled={!studio.canEdit}
			onclick={() => studio.edits.keepTake(take.id, !take.kept)}
		/>
		<IconButton
			size="s"
			icon="trash"
			label={t('take.delete', { n: number })}
			why={take.kept && t('take.isKept')}
			disabled={!studio.canEdit}
			onclick={() => studio.edits.removeTake(take.id)}
		/>
	</div>
	<!-- the same as the button with its name, for the pointer -->
	<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
	<div
		class="track"
		onclick={() => studio.canEdit && void steps.take(clip.id, take.id)}
		title={plays ? t('take.plays') : t('take.choose', { n: number })}
	>
		<canvas aria-hidden="true" {@attach picture}></canvas>
		{#if plays && to > 0 && from < time.width}
			<span class="ring" style:left="{from}px" style:width="{to - from}px"></span>
		{/if}
		{#if findings.length}
			<div
				class="findings {beside.side}"
				style:left={beside.side === 'before' ? undefined : `${beside.at}px`}
				style:right={beside.side === 'before' ? `${beside.at}px` : undefined}
				aria-hidden="true"
			>
				{#each findings.slice(0, beside.most) as finding (finding)}
					<span class={{ good: GOOD.has(finding), neutral: finding === 'older' }}>
						<Icon
							name={GOOD.has(finding) ? 'check' : finding === 'older' ? 'info' : 'warning'}
							size={13}
						/>
						{findingText(finding)}
					</span>
				{/each}
			</div>
		{/if}
	</div>
</div>

<style>
	.take {
		display: grid;
		grid-template-columns: var(--heads) 1fr;
		height: 46px;
		border-bottom: 1px solid #17171b;
	}
	.head {
		display: flex;
		align-items: center;
		gap: 2px;
		min-width: 0;
		padding: 0 6px 0 8px;
		border-left: 3px solid var(--stem);
		border-right: 1px solid var(--line);
	}
	.choose {
		flex: 1;
		display: grid;
		min-width: 0;
		height: 36px;
		align-content: center;
		padding: 0 6px;
		border: 0;
		border-radius: 6px;
		background: none;
		box-shadow: none;
		text-align: left;
		line-height: 1.25;
	}
	.choose:hover:not(:disabled) {
		background: var(--panel-2);
		border-color: transparent;
	}
	.choose b {
		font-size: 0.8rem;
		font-weight: 600;
		color: var(--muted);
	}
	.plays .choose b {
		color: var(--signal);
	}
	small {
		overflow: hidden;
		font-size: 0.7rem;
		font-weight: 400;
		text-overflow: ellipsis;
		white-space: nowrap;
		color: var(--faint);
	}
	.track {
		position: relative;
		min-width: 0;
		overflow: clip;
		cursor: pointer;
	}
	canvas {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
	}
	.ring {
		position: absolute;
		top: 3px;
		bottom: 3px;
		border: 1.5px solid var(--signal);
		border-radius: 6px;
	}
	.findings {
		position: absolute;
		top: 50%;
		display: grid;
		grid-template-rows: repeat(2, auto);
		grid-auto-flow: column;
		align-content: center;
		gap: 1px 18px;
		transform: translateY(-50%);
		font-size: 0.72rem;
		line-height: 1.35;
		color: var(--text);
	}
	.findings span {
		display: flex;
		align-items: center;
		gap: 5px;
		white-space: nowrap;
	}
	.findings :global(svg) {
		flex: none;
		color: var(--warn);
	}
	.findings .good {
		color: var(--muted);
	}
	.findings .neutral :global(svg),
	.findings .good :global(svg) {
		color: var(--muted);
	}
	.findings.on {
		display: flex;
		gap: 10px;
		padding: 2px 8px;
		border-radius: 6px;
		background: rgba(9, 9, 11, 0.88);
	}
</style>
