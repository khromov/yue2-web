<!--
	What can be pressed and read on one clip; its ground and its outline are on the lane's canvas below.
	The pointer's work (moving, trimming, fades) is done by whoever holds the lanes (grab.ts), told by
	data-grab.
-->
<script lang="ts">
	import { stemsTexts } from '../../i18n/stems';
	import { kitTexts } from '../../i18n/kit';
	import type { StudioJob } from '../../state/queue.svelte';
	import { studio } from '../../state/studio.svelte';
	import Icon from '../kit/Icon.svelte';
	import { underPointer, type Point } from '../kit/popover';
	import { choose } from './actions';
	import ClipWork from './ClipWork.svelte';
	import { hearing } from './heard-now.svelte';
	import type { Row, ShownClip } from './placed';
	import { stemsView } from './stems-view.svelte';
	import { reasonsText, takeNumber } from './texts';
	import type { TakeSteps } from './take-steps.svelte';

	let {
		shown,
		place,
		steps,
		job,
		chosen,
		stop,
		row,
		word,
		onmenu
	}: {
		shown: ShownClip;
		/** "Bass, Chorus 2" */
		place: string;
		steps: TakeSteps;
		/** What is being made for it. */
		job: StudioJob | null;
		chosen: boolean;
		/** Where Tab enters the lanes. */
		stop: boolean;
		/** Its place in the lane's height, where several lie on the same bars. */
		row: Row & { height: number };
		/** Says "Out of date" on the clip: not where every clip would say it. */
		word: boolean;
		onmenu: (clipId: string, at: Point) => void;
	} = $props();

	const { t } = stemsTexts;
	const { t: k } = kitTexts;

	const clip = $derived(shown.clip);
	const scale = $derived(stemsView.time.scale);
	const left = $derived(shown.from * scale);
	const width = $derived((shown.to - shown.from) * scale);
	/** Its keys stay in sight when its beginning is out of it. */
	const slid = $derived(
		Math.max(0, Math.min(stemsView.offset - left, width - 92, 1e6)) *
			(stemsView.offset > left ? 1 : 0)
	);

	/** A take that is only listened to; what the clip shows then is that one. */
	const heard = $derived(hearing.takes.get(clip.id));
	const takeId = $derived(heard ?? steps.of(clip));
	const number = $derived(takeNumber(clip, takeId));
	const take = $derived(clip.takes.find((x) => x.id === takeId) ?? null);
	const name = $derived(
		take && (take.origin.type === 'import' || take.origin.type === 'midi') ? take.origin.name : ''
	);
	const reasons = $derived(studio.staleReasons(clip.id));
	const missing = $derived(!!take?.assetId && studio.found.missing.includes(take.assetId));
	const free = $derived(clip.sectionId === null);
	const open = $derived(stemsView.openClip === clip.id);

	function step(by: 1 | -1) {
		choose(clip.id);
		steps.step(clip, by);
	}

	const words = $derived(
		[
			place,
			take ? t('clip.take', { n: number, count: clip.takes.length }) : t('clip.silent'),
			...(heard ? [t('hearing.notInSong')] : []),
			...(row.rows > 1 ? [t('clip.twice')] : []),
			...(free ? [t('clip.free')] : []),
			...(missing ? [t('clip.missing')] : []),
			...(reasons.length ? [`${k('outOfDate')}: ${reasonsText(reasons)}`] : [])
		].join(' · ')
	);
</script>

<div
	class={['clip', { chosen, open, copy: shown.copy, narrow: width < 92, tiny: width < 40 }]}
	data-clip={clip.id}
	style:left="{left}px"
	style:width="{width}px"
	style:top="{row.row * row.height + 3}px"
	style:height="{row.height - 6}px"
>
	{#if word && reasons.length && take && !job && width > 128}
		<span class="old" aria-hidden="true">{k('outOfDate')}</span>
	{/if}
	<button
		type="button"
		class="body"
		data-grab="move"
		tabindex={stop ? 0 : -1}
		aria-label={words}
		aria-pressed={chosen}
		title={words}
		oncontextmenu={underPointer((at) => onmenu(clip.id, at))}
	></button>
	{#if studio.canEdit}
		<span class="edge from" data-grab="from"></span>
		<span class="edge to" data-grab="to"></span>
		{#if take}
			{@const seconds = studio.transport.duration / (studio.transport.beats || 1)}
			<span
				class={['fade', { set: shown.fadeIn > 0 }]}
				data-grab="fadeIn"
				title={t('clip.fadeIn')}
				style:left="{(shown.fadeIn / seconds) * scale}px"
			></span>
			<span
				class={['fade end', { set: shown.fadeOut > 0 }]}
				data-grab="fadeOut"
				title={t('clip.fadeOut')}
				style:right="{(shown.fadeOut / seconds) * scale}px"
			></span>
		{/if}
	{/if}
	<div class="keys" style:transform="translateX({slid}px)">
		{#if clip.takes.length > 1}
			<button
				type="button"
				class="step"
				tabindex={chosen ? 0 : -1}
				aria-label={t('take.previous')}
				title={t('take.previous')}
				disabled={!studio.canEdit}
				onclick={() => step(-1)}
			>
				<Icon name="previous" size={13} />
			</button>
		{/if}
		{#if heard}<span class="live"><Icon name="play" size={11} /></span>{/if}
		<!-- one take is no choice: that number would stand on every clip and hide those that have one -->
		<button
			type="button"
			class={['count', { only: clip.takes.length < 2 && take, live: heard }]}
			tabindex={chosen ? 0 : -1}
			aria-expanded={open}
			aria-label={t('take.all', { n: number, count: clip.takes.length })}
			title={t('take.open')}
			onclick={() => {
				choose(clip.id);
				stemsView.openClip = open ? null : clip.id;
			}}
		>
			{#if clip.takes.length < 2 && take}
				<Icon name={open ? 'up' : 'down'} size={13} />
			{:else}
				{number || '–'}/{clip.takes.length}
			{/if}
		</button>
		{#if clip.takes.length > 1}
			<button
				type="button"
				class="step"
				tabindex={chosen ? 0 : -1}
				aria-label={t('take.next')}
				title={t('take.next')}
				disabled={!studio.canEdit}
				onclick={() => step(1)}
			>
				<Icon name="next" size={13} />
			</button>
		{/if}
		{#if missing}
			<span class="sign" title={t('clip.missing')}><Icon name="error" size={14} /></span>
		{/if}
		{#if free}
			<span class="sign free" title={t('clip.free')}><Icon name="pin" size={14} /></span>
		{/if}
		{#if row.rows > 1 && width > 128}<span class="name">{t('clip.twice')}</span>
		{:else if name && width > 150}<span class="name">{name}</span>{/if}
		{#if !take && width > 120}<span class="name">{t('clip.silentLabel')}</span>{/if}
	</div>
	{#if job}<ClipWork {job} {width} />{/if}
</div>

<style>
	.clip {
		position: absolute;
		border-radius: 6px;
	}
	.clip.copy {
		opacity: 0.75;
	}
	.clip.chosen::after {
		content: '';
		position: absolute;
		inset: 0 0.5px;
		border: 1.5px solid var(--signal);
		border-radius: inherit;
		pointer-events: none;
	}
	.body {
		position: absolute;
		inset: 0;
		width: 100%;
		padding: 0;
		border: 0;
		border-radius: inherit;
		background: none;
		box-shadow: none;
		cursor: grab;
		touch-action: pan-y;
	}
	.chosen .body {
		touch-action: none;
	}
	.body:hover:not(:disabled) {
		background: rgba(255, 255, 255, 0.045);
	}
	.body:active:not(:disabled) {
		transform: none;
		cursor: grabbing;
	}
	.body:focus-visible {
		outline-offset: 1px;
	}
	/* its ring over the clips beside it */
	.clip:has(> .body:focus-visible) {
		z-index: 1;
	}

	.edge {
		position: absolute;
		top: 0;
		bottom: 0;
		width: 8px;
		cursor: ew-resize;
		touch-action: none;
	}
	.edge.from {
		left: 0;
	}
	.edge.to {
		right: 0;
	}
	.edge::after {
		content: '';
		position: absolute;
		top: 32%;
		bottom: 32%;
		width: 2px;
		border-radius: 2px;
		background: var(--stem-text);
		opacity: 0;
	}
	.edge.from::after {
		left: 3px;
	}
	.edge.to::after {
		right: 3px;
	}
	.clip:hover .edge::after {
		opacity: 0.55;
	}
	.clip .edge:hover::after {
		opacity: 1;
	}

	/* a dot at the top of the slope; what can be hit is larger */
	.fade {
		position: absolute;
		top: 23px;
		width: 9px;
		height: 9px;
		margin-left: -1px;
		border: 1.5px solid var(--stem-text);
		border-radius: 50%;
		background: var(--stem-fill);
		cursor: ew-resize;
		touch-action: none;
		opacity: 0;
	}
	.fade.end {
		margin: 0 -1px 0 0;
	}
	.fade::before {
		content: '';
		position: absolute;
		inset: -8px;
	}
	.clip:hover .fade,
	.fade.set {
		opacity: 1;
	}

	.keys {
		position: absolute;
		top: 0;
		left: 4px;
		max-width: calc(100% - 8px);
		display: flex;
		align-items: center;
		height: 24px;
		color: var(--stem-text);
		pointer-events: none;
	}
	.keys button {
		display: grid;
		place-items: center;
		pointer-events: auto;
		height: 24px;
		min-width: 24px;
		padding: 0;
		border: 0;
		border-radius: 5px;
		background: none;
		box-shadow: none;
		color: inherit;
	}
	.keys button:hover:not(:disabled) {
		background: rgba(9, 9, 11, 0.55);
		color: var(--text);
	}
	.keys button:focus-visible {
		outline-offset: -2px;
	}
	.count {
		font-family: var(--mono);
		font-size: 0.7rem;
		font-weight: 550;
	}
	/* the way to a single take, for the pointer that looks for it and for the keyboard */
	.count.only {
		opacity: 0;
	}
	.clip:hover .count.only,
	.chosen .count.only,
	.count.only:focus-visible,
	.count.only[aria-expanded='true'] {
		opacity: 1;
	}
	.live {
		display: grid;
		color: var(--signal);
	}
	.keys button.live {
		color: var(--signal);
	}
	.old {
		position: absolute;
		right: 5px;
		bottom: 5px;
		padding: 0 6px;
		border-radius: 5px;
		background: rgba(9, 9, 11, 0.82);
		font-size: 0.68rem;
		font-weight: 550;
		line-height: 1.55;
		color: var(--text);
		pointer-events: none;
	}
	.narrow .count {
		padding: 0 4px;
	}
	/* hidden and not left out: while the song is zoomed they would come and go by the hundred */
	.narrow .keys .step,
	.tiny .keys .count,
	.narrow .fade {
		display: none;
	}
	.clip:not(:hover):not(.chosen) .step {
		opacity: 0.6;
	}
	.sign {
		display: grid;
		margin-left: 2px;
		color: var(--err);
	}
	.sign.free {
		color: inherit;
		opacity: 0.85;
		/* for its title */
		pointer-events: auto;
	}
	.name {
		margin-left: 4px;
		overflow: hidden;
		font-size: 0.72rem;
		font-weight: 550;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
</style>
