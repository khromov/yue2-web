<!-- One stem in the sections that are selected: what is wrong with it, its take, and another one. -->
<script lang="ts">
	import { commonTexts } from '../../i18n/common';
	import { stemsTexts } from '../../i18n/stems';
	import type { Track } from '../../model';
	import type { Run } from '../../make/jobs';
	import { activeTake } from '../../make/takes';
	import { studio } from '../../state/studio.svelte';
	import { errorText, refusalText, wayText } from '../../state/texts';
	import { lineFor } from '../../theory/lines';
	import Icon from '../kit/Icon.svelte';
	import { groupFor, openSettings } from '../settings/go.svelte';
	import ClipForm from './ClipForm.svelte';
	import JobCard from './JobCard.svelte';
	import { chosenNotes } from './note-sources';
	import { trackNames } from '../shared/names';
	import OwnSound from './OwnSound.svelte';
	import StemForm from './StemForm.svelte';
	import StemTakes from './StemTakes.svelte';
	import { stemsView } from './stems-view.svelte';
	import TakeCard from './TakeCard.svelte';
	import { reasonsText } from './texts';
	import type { TakeSteps } from './take-steps.svelte';
	import { toldHere } from '../shell/told-here.svelte';
	import { failedOn, jobOn } from './work';

	let {
		track,
		run,
		all,
		steps
	}: {
		track: Track;
		run: Run;
		/** All of the song: nothing is selected, or everything. */
		all: boolean;
		steps: TakeSteps;
	} = $props();

	const { t } = stemsTexts;
	const { t: c } = commonTexts;

	const name = $derived(trackNames(studio.project.tracks)[track.id]);
	const clip = $derived(studio.view.track?.id === track.id ? studio.view.clip : null);
	const take = $derived(clip && activeTake(clip));
	const reasons = $derived(clip ? studio.staleReasons(clip.id) : []);
	const played = $derived(track.kind === 'vocals' || lineFor(track.kind) !== null);
	const own = $derived(
		take && (['recording', 'import', 'midi'] as string[]).includes(take.origin.type) ? take : null
	);
	const ids = $derived(studio.project.sections.slice(run.first, run.last + 1).map((s) => s.id));
	const sectionId = $derived(ids[0] ?? null);
	const job = $derived(jobOn(studio, track, sectionId));
	const failed = $derived(failedOn(studio, { trackId: track.id, run }));
	toldHere(() => failed);

	/** The way back to a take that fits: as this one was made. */
	const solo = $derived(take?.origin.type === 'solo');
	const notes = $derived(
		chosenNotes(studio.project, track, run, stemsView.madeFrom(track.id)).notes
	);
	const again = $derived.by(() => {
		if (!solo) return studio.queue.sectionsOrder(run, { use: true });
		return notes && studio.queue.stemOrder(track.id, run, { notes, use: true });
	});
	const whyAgain = $derived.by(() => {
		if (solo && !notes) return t('notes.first');
		const refusal = again && studio.queue.whyNot(again);
		return refusal && refusalText(refusal);
	});
</script>

{#if job}
	<JobCard {job} />
{:else if failed}
	<div class="news" role="group" aria-label={t('failed.title')}>
		<p>
			<Icon name="error" size={16} />
			<span>
				<b>{t('failed.title')}</b>
				{failed.error ? errorText(failed.error) : failed.refusal ? refusalText(failed.refusal) : ''}
			</span>
		</p>
		<div class="ways">
			{#if failed.error?.ways.includes('settings')}
				<button
					type="button"
					class="small"
					onclick={() => openSettings(groupFor(failed.error?.code))}
				>
					{wayText('settings')}
				</button>
			{/if}
			<button type="button" class="small" onclick={() => studio.queue.retry(failed.id)}>
				{c('tryAgain')}
			</button>
			<button type="button" class="ghost small" onclick={() => studio.queue.dismiss(failed.id)}>
				{t('failed.dismiss')}
			</button>
		</div>
	</div>
{/if}

{#if reasons.length && !job}
	<div class="news">
		<p>
			<span>
				<b>{t('stale.title')}</b>
				{t('stale.text', { reasons: reasonsText(reasons) })}
			</span>
		</p>
		<button
			type="button"
			class="primary"
			disabled={whyAgain !== null}
			title={whyAgain}
			onclick={() => again && studio.queue.add(again)}
		>
			<Icon name="again" size={16} />
			{solo ? t('stale.stem') : c('make.sectionAgain')}
		</button>
		<p class="small-print">{solo ? t('stale.stemNote') : t('stale.bandNote')}</p>
	</div>
{/if}

{#if clip}
	<TakeCard {track} {clip} {steps} />
{:else}
	<StemTakes {track} {name} {ids} {all} />
{/if}

{#if own && clip}
	<section>
		<OwnSound {track} {clip} take={own} />
	</section>
{/if}

{#if played && !(own && track.kind === 'other')}
	<section>
		<h3>{clip ? t('stem.another', { name }) : t('stem.alone', { name })}</h3>
		<StemForm {track} {run} primary={!reasons.length} />
	</section>
{:else if !played && !clip}
	<p class="none">{t('stem.recordHere')}</p>
	<button type="button" onclick={() => studio.view.setTab('record')}>
		{t('takes.record')}
	</button>
{/if}

{#if clip}
	<details>
		<summary>{t('clip.more')}<Icon name="down" size={14} /></summary>
		<ClipForm {clip} {take} />
	</details>
{/if}

<style>
	.news {
		display: grid;
		gap: 10px;
		padding: 12px;
		border: 1px solid var(--line-2);
		border-radius: 10px;
		background: var(--panel-2);
	}
	.news p {
		display: flex;
		gap: 9px;
		font-size: 0.84rem;
		line-height: 1.5;
	}
	.news p :global(svg) {
		flex: none;
		margin-top: 3px;
		color: var(--err);
	}
	.news b {
		display: block;
		font-weight: 650;
	}
	.news .primary {
		display: flex;
		align-items: center;
		justify-content: center;
		gap: 8px;
	}
	.news .small-print {
		font-size: 0.78rem;
		color: var(--muted);
	}
	.ways {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
	}
	section {
		display: grid;
		gap: 12px;
	}
	/* not when it is the first thing below the heading */
	section:not(:first-child) {
		padding-top: 16px;
		border-top: 1px solid var(--line);
	}
	.none {
		font-size: 0.84rem;
		color: var(--muted);
	}
	details {
		padding-top: 6px;
		border-top: 1px solid var(--line);
	}
	summary {
		display: flex;
		align-items: center;
		justify-content: space-between;
		min-height: 32px;
		font-size: 0.84rem;
		font-weight: 600;
		list-style: none;
		cursor: pointer;
	}
	summary::-webkit-details-marker {
		display: none;
	}
	summary :global(svg) {
		color: var(--muted);
		transition: transform 0.15s;
	}
	details[open] summary :global(svg) {
		transform: rotate(180deg);
	}
</style>
