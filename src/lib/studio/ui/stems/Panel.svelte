<!--
	Beside the lanes: what can be done with what is selected there. One stem in some sections, the whole
	band in them, or the whole song when nothing is.
-->
<script lang="ts">
	import { commonTexts } from '../../i18n/common';
	import { stemsTexts } from '../../i18n/stems';
	import { beatsPerBar } from '../../model';
	import { studio } from '../../state/studio.svelte';
	import Segmented from '../kit/Segmented.svelte';
	import { stemIcon } from '../kit/stems';
	import BandPanel from './BandPanel.svelte';
	import Changes from './Changes.svelte';
	import { runName, trackNames } from '../shared/names';
	import { chooseBand, chooseTrack } from './actions';
	import Hearing from './Hearing.svelte';
	import { shortName } from './names';
	import StemPanel from './StemPanel.svelte';
	import { stemsView } from './stems-view.svelte';
	import type { TakeSteps } from './take-steps.svelte';
	import { renewable } from '../../make/stale';
	import { changesOf } from './work';

	let { names, steps }: { names: readonly string[]; steps: TakeSteps } = $props();

	const { t } = stemsTexts;
	const { t: c } = commonTexts;

	const project = $derived(studio.project);
	const run = $derived(studio.target);
	const all = $derived(run.first === 0 && run.last === project.sections.length - 1);
	const track = $derived(studio.view.track);
	const scope = $derived(track && stemsView.scope === 'stem' ? 'stem' : 'band');
	const bar = $derived(beatsPerBar(project.meter));
	const bars = $derived({
		from: (studio.starts[run.first] ?? 0) / bar + 1,
		to: (studio.starts[run.last + 1] ?? 0) / bar
	});

	const changes = $derived(studio.queue.busy ? [] : changesOf(studio.sectionStates));
	/** Before a first song everything is to be made: the big key says so. */
	const behind = $derived(project.songs.some((s) => s.kind === 'band') ? changes : []);
	const whole = $derived(all && scope === 'band');
	/** What is behind in the sections shown is said and done above. */
	const elsewhere = $derived(behind.some((x) => x.index < run.first || x.index > run.last));
	/** A new take of the band helps: not where only stems of the person's own choice are old. */
	const helps = $derived(renewable(project, studio.pending).length > 0);
</script>

<aside aria-label={t('panel')}>
	<div class="scroll" data-keep-scroll="panel">
		<header>
			<h2>{all ? t('panel.song') : runName(project.sections, run)}</h2>
			<p>
				{bars.from === bars.to ? t('panel.bar', { bar: bars.from }) : t('panel.bars', bars)} · {c(
					'bars',
					{ count: bars.to - bars.from + 1 }
				)}
			</p>
			{#if track}
				<Segmented
					label={t('panel.scope')}
					stretch
					options={[
						{
							value: 'stem',
							label: shortName(trackNames(studio.project.tracks)[track.id]),
							icon: stemIcon(track.kind)
						},
						{ value: 'band', label: t('panel.band') }
					]}
					value={scope}
					onchange={(s: 'stem' | 'band') => (s === 'band' ? chooseBand() : chooseTrack(track.id))}
				/>
			{/if}
		</header>
		{#if scope === 'stem' && track}
			{#key track.id}<StemPanel {track} {run} {all} {steps} />{/key}
		{:else}
			<BandPanel {run} {all} primary={!all || !helps} />
		{/if}
	</div>
	<Hearing />
	{#if whole ? behind.length : elsewhere && helps}
		<Changes changes={behind} {names} {whole} />
	{/if}
</aside>

<style>
	aside {
		display: flex;
		flex-direction: column;
		min-height: 0;
		border-left: 1px solid var(--line);
		background: var(--panel);
	}
	.scroll {
		flex: 1;
		display: flex;
		flex-direction: column;
		gap: 16px;
		min-height: 0;
		padding: 14px 16px 20px;
		overflow: auto;
		scrollbar-width: thin;
		scrollbar-color: var(--line-2) transparent;
	}
	header {
		display: grid;
		gap: 2px;
	}
	header :global([role='radiogroup']) {
		margin-top: 10px;
		min-width: 0;
	}
	header :global([role='radio']) {
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	h2 {
		overflow: hidden;
		font-size: 1rem;
		text-overflow: ellipsis;
	}
	p {
		font-size: 0.8rem;
		color: var(--muted);
		font-variant-numeric: tabular-nums;
	}
</style>
