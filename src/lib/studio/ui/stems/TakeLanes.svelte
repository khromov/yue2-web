<!--
	All takes of one clip, below its lane and in time with it: listen to each by itself, choose, keep,
	throw away, and make more.
-->
<script lang="ts">
	import { slide } from 'svelte/transition';
	import { stemsTexts } from '../../i18n/stems';
	import type { Track } from '../../model';
	import { studio } from '../../state/studio.svelte';
	import { refusalText } from '../../state/texts';
	import Icon from '../kit/Icon.svelte';
	import IconButton from '../kit/IconButton.svelte';
	import { lineFor } from '../../theory/lines';
	import { trackNames } from '../shared/names';
	import { chosenNotes } from './note-sources';
	import { sectionsUnder, type PlacedClip } from './placed';
	import { calm } from './calm';
	import { stemsView } from './stems-view.svelte';
	import TakeRow from './TakeRow.svelte';
	import type { TakeSteps } from './take-steps.svelte';

	let {
		track,
		placed,
		tempo,
		steps,
		place
	}: {
		track: Track;
		placed: PlacedClip;
		tempo: number;
		steps: TakeSteps;
		/** "Chorus 2"; null: it stands between the sections. */
		place: string | null;
	} = $props();

	const { t } = stemsTexts;
	const clip = $derived(placed.clip);
	const name = $derived(trackNames(studio.project.tracks)[track.id]);

	/** A recording is made by the person; everything else can be made for them. */
	const canBeMade = $derived(track.kind === 'vocals' || lineFor(track.kind) !== null);
	const run = $derived.by(() => {
		return sectionsUnder(studio.starts, placed);
	});
	const notes = $derived(
		run && chosenNotes(studio.project, track, run, stemsView.madeFrom(track.id)).notes
	);
	const order = $derived(notes && run && studio.queue.stemOrder(track.id, run, { notes }));
	const refusal = $derived(order && studio.queue.whyNot(order));
	const why = $derived(!notes ? t('notes.first') : refusal && refusalText(refusal));
	const left = $derived(
		Math.max(
			10,
			Math.min(
				(placed.from - stemsView.time.left) * stemsView.time.scale,
				stemsView.time.width - 330
			)
		)
	);
</script>

<div
	class="takes"
	data-stem={track.kind}
	role="group"
	aria-label={t('takes.of', { place: place ? `${name}, ${place}` : name })}
	transition:slide={{ duration: calm() ? 0 : 160 }}
	onintroend={(e) =>
		e.currentTarget.scrollIntoView({ block: 'nearest', behavior: calm() ? 'auto' : 'smooth' })}
>
	{#each clip.takes as take, i (take.id)}
		<TakeRow {track} {placed} {take} number={i + 1} {tempo} {steps} />
	{/each}
	<div class="last">
		<div class="head">
			<button
				type="button"
				class={['ghost small silent', { on: clip.active === null }]}
				aria-pressed={clip.active === null}
				disabled={!studio.canEdit}
				onclick={() => void steps.take(clip.id, null)}
			>
				<Icon name={clip.active === null ? 'check' : 'mute'} size={14} />
				{t('takes.silent')}
			</button>
		</div>
		<div class="track"></div>
	</div>
	<div class="last">
		<div class="head">
			<button type="button" class="ghost small" onclick={() => (stemsView.openClip = null)}>
				<Icon name="up" size={14} />
				{t('takes.close')}
			</button>
		</div>
		<div class="track">
			<div class="more" style:margin-left="{left}px">
				{#if canBeMade && run}
					<span id="more-{clip.id}">{t('takes.more', { name })}</span>
					{#each [1, 2, 4] as takes (takes)}
						<IconButton
							face
							size="s"
							label={t('takes.make', { count: takes })}
							{why}
							onclick={() => notes && studio.queue.makeStem(track.id, run, { notes, takes })}
						>
							+{takes}
						</IconButton>
					{/each}
				{:else if track.kind === 'recording'}
					<button type="button" class="small" onclick={() => studio.view.setTab('record')}>
						<Icon name="microphone" size={14} />
						{t('takes.record')}
					</button>
				{/if}
			</div>
		</div>
	</div>
</div>

<style>
	.takes {
		border-bottom: 1px solid var(--line-2);
		background: #0b0b0d;
	}
	.last:has(.silent) {
		border-bottom: 1px solid #17171b;
	}
	.last {
		display: grid;
		grid-template-columns: var(--heads) 1fr;
		height: 40px;
	}
	.head {
		display: flex;
		align-items: center;
		padding-left: 8px;
		border-left: 3px solid var(--stem);
		border-right: 1px solid var(--line);
	}
	.head button {
		display: inline-flex;
		align-items: center;
		gap: 6px;
	}
	.silent.on {
		color: var(--signal);
	}
	.track {
		overflow: clip;
	}
	.more {
		display: flex;
		align-items: center;
		gap: 6px;
		height: 100%;
		font-size: 0.8rem;
		color: var(--muted);
		white-space: nowrap;
	}
	.more > span {
		margin-right: 4px;
	}
	.more button {
		display: inline-flex;
		align-items: center;
		gap: 6px;
	}
</style>
