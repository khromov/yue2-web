<!-- The take the selected clip plays: which one, from where, how it came out. -->
<script lang="ts">
	import { commonTexts } from '../../i18n/common';
	import { stemsTexts } from '../../i18n/stems';
	import type { Clip, Track } from '../../model';
	import { studio } from '../../state/studio.svelte';
	import Icon from '../kit/Icon.svelte';
	import IconButton from '../kit/IconButton.svelte';
	import { findingsOf, findingText, GOOD } from '../shared/findings';
	import { stemsView } from './stems-view.svelte';
	import { originText, takeNumber, whenText } from './texts';
	import { usePicks } from './actions';
	import { stemTakes, takeEverywhere } from './takes';
	import type { TakeSteps } from './take-steps.svelte';

	let { track, clip, steps }: { track: Track; clip: Clip; steps: TakeSteps } = $props();

	const { t } = stemsTexts;
	const { t: c } = commonTexts;

	const id = $derived(steps.of(clip));
	const take = $derived(clip.takes.find((x) => x.id === id) ?? null);
	const findings = $derived(
		take ? findingsOf(studio.project, track, clip, take).filter((f) => f !== 'older') : []
	);
	const alone = $derived(
		studio.transport.audition?.type === 'take' && studio.transport.audition.takeId === id
	);
	/** The same take where the song has another one: offered to be used there as well. */
	const every = $derived.by(() => {
		const { project } = studio;
		const ids = project.sections.map((s) => s.id);
		const found = id && takeEverywhere(stemTakes(project, track, ids), id);
		return found && !found.plays ? found : null;
	});
	const open = $derived(stemsView.openClip === clip.id);
</script>

<div class="card">
	<div class="now">
		<IconButton
			icon={alone ? 'stop' : 'play'}
			face
			label={alone ? c('stop') : t('take.aloneNow')}
			pressed={alone}
			disabled={!take}
			onclick={() =>
				take && void studio.transport.listen({ type: 'take', takeId: take.id, alone: true })}
		/>
		<div class="words">
			<b>
				{take ? c('take', { n: takeNumber(clip, id) }) : t('clip.silentLabel')}
				{#if take}<span>{t('take.of', { count: clip.takes.length })}</span>{/if}
			</b>
			{#if take}<small>{originText(take)} · {whenText(take.createdAt)}</small>{/if}
		</div>
		<IconButton
			icon="previous"
			label={t('take.previous')}
			disabled={clip.takes.length < 2 || !studio.canEdit}
			onclick={() => steps.step(clip, -1)}
		/>
		<IconButton
			icon="next"
			label={t('take.next')}
			disabled={clip.takes.length < 2 || !studio.canEdit}
			onclick={() => steps.step(clip, 1)}
		/>
	</div>
	{#if findings.length}
		<ul>
			{#each findings as finding (finding)}
				<li class={{ good: GOOD.has(finding) }}>
					<Icon name={GOOD.has(finding) ? 'check' : 'warning'} size={14} />
					{findingText(finding)}
				</li>
			{/each}
		</ul>
	{/if}
	{#if every}
		<button
			type="button"
			class="small every"
			disabled={!studio.canEdit}
			onclick={() => void usePicks(every.picks)}
		>
			{t('take.everywhere')}
		</button>
	{/if}
	<button
		type="button"
		class="ghost small all"
		aria-expanded={open}
		onclick={() => (stemsView.openClip = open ? null : clip.id)}
	>
		<Icon name={open ? 'up' : 'down'} size={14} />
		{open ? t('takes.close') : t('take.open')}
	</button>
</div>

<style>
	.card {
		display: grid;
		gap: 8px;
	}
	.now {
		display: flex;
		align-items: center;
		gap: 4px;
	}
	.words {
		flex: 1;
		display: grid;
		min-width: 0;
		margin-left: 6px;
		line-height: 1.35;
	}
	b {
		font-size: 0.88rem;
		font-weight: 600;
	}
	b span {
		font-weight: 400;
		color: var(--muted);
	}
	small {
		overflow: hidden;
		font-size: 0.76rem;
		text-overflow: ellipsis;
		white-space: nowrap;
		color: var(--muted);
	}
	ul {
		display: grid;
		gap: 3px;
		margin: 0;
		padding: 0;
		list-style: none;
		font-size: 0.8rem;
	}
	li {
		display: flex;
		gap: 7px;
		line-height: 1.4;
	}
	li :global(svg) {
		flex: none;
		margin-top: 2px;
		color: var(--warn);
	}
	.good {
		color: var(--muted);
	}
	.good :global(svg) {
		color: var(--muted);
	}
	.every {
		justify-self: start;
	}
	.all {
		display: inline-flex;
		align-items: center;
		justify-self: start;
		gap: 6px;
		margin-left: -9px;
	}
</style>
