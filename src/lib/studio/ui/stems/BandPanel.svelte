<!--
	The whole band in the sections that are selected, or in all of the song: which take plays, how hard
	the style and the lyrics pull, and the same again.
-->
<script lang="ts">
	import { commonTexts } from '../../i18n/common';
	import { songTexts } from '../../i18n/song';
	import { stemsTexts } from '../../i18n/stems';
	import type { Run } from '../../make/jobs';
	import { hasWords } from '../../make/request';
	import type { Strength } from '../../model';
	import { STRENGTH_RANGE, USUAL_STRENGTH } from '../../state/settings';
	import { SURE } from '../../make/run';
	import { studio } from '../../state/studio.svelte';
	import { notInPlaceText, refusalText } from '../../state/texts';
	import Icon from '../kit/Icon.svelte';
	import type { MenuEntry } from '../kit/menu';
	import Segmented from '../kit/Segmented.svelte';
	import Slider from '../kit/Slider.svelte';
	import { placeName } from '../shared/names';
	import { howStrong } from '../song/strength';
	import JobCard from './JobCard.svelte';
	import { stemsView } from './stems-view.svelte';
	import TakeList, { type TakeItem } from './TakeList.svelte';
	import Takes from './Takes.svelte';
	import { bandTakes } from './takes';
	import { whenText } from './texts';

	let {
		run,
		all,
		primary
	}: {
		run: Run;
		/** All of the song: nothing is selected, or everything. */
		all: boolean;
		primary: boolean;
	} = $props();

	const { t } = stemsTexts;
	const { t: c } = commonTexts;
	// the same setting as in Song, so in the same words
	const { t: s } = songTexts;
	const project = $derived(studio.project);
	const locked = $derived(!studio.canEdit);
	const sections = $derived(project.sections.slice(run.first, run.last + 1));
	const ids = $derived(sections.map((s) => s.id));

	const takes = $derived(bandTakes(project, run));
	const rows = $derived(
		takes.songs.map((song, i): TakeItem => {
			const heard = studio.transport.isAuditioned(song.id);
			const part = takes.parts.get(song.id);
			const when = whenText(song.createdAt);
			return {
				id: song.id,
				small: part ? `${placeName(project.sections, part)} · ${when}` : when,
				plays: takes.playing === song.id,
				heard,
				listenLabel: heard ? t('take.stop', { n: i + 1 }) : t('band.listen', { n: i + 1 }),
				onlisten: () =>
					void studio.transport.listen({
						type: 'song',
						songId: song.id,
						...(!all && { sectionIds: ids })
					}),
				onuse: () => studio.edits.useSong(song.id, all ? undefined : ids)
			};
		})
	);
	const job = $derived(
		studio.queue.jobs.find(
			(j) =>
				j.active &&
				j.projectId === project.id &&
				(j.kind === 'song' || j.kind === 'sections') &&
				j.sectionIds.some((id) => ids.includes(id))
		) ?? null
	);

	const entriesFor = (songId: string): MenuEntry[] => [
		...(studio.setup.canSplit
			? [
					{
						label: t('band.split'),
						icon: 'split',
						note: t('band.splitNote'),
						disabled: locked,
						onselect: () => void studio.queue.splitAgain(songId)
					} as const,
					null
				]
			: []),
		{
			label: t('band.delete'),
			icon: 'trash',
			danger: true,
			disabled: locked,
			onselect: () => void studio.edits.removeSong(songId)
		}
	];

	// ------------------------------------------------------------------------------ strength

	/** As it was left; the first time open where there is room for all of the panel. */
	let unfolded = $state(stemsView.strengthOpen ?? stemsView.height > 540);
	const strength = $derived(sections[0]?.strength ?? project.strength);
	const isOwn = $derived(!all && sections.some((s) => s.strength !== null));
	function pull(change: Partial<Strength>) {
		if (all) studio.edits.setStrength(change);
		else studio.edits.setRunStrength(run, { ...strength, ...change });
	}
	const rest = $derived(all ? USUAL_STRENGTH : project.strength);
	const words = (which: keyof Strength) => (v: number) =>
		s(`strength.${howStrong(v, STRENGTH_RANGE[which], USUAL_STRENGTH[which])}`);
	const summary = $derived.by(() => {
		const [style, lyrics] = [words('style')(strength.style), words('lyrics')(strength.lyrics)];
		const usual = s('strength.usual');
		return style === usual && lyrics === usual ? usual : s('strength.both', { style, lyrics });
	});

	// ------------------------------------------------------------------------------ once more

	const needsTune = $derived(sections.some((s) => hasWords(s) && !s.melody.length));
	const options = $derived({ tune: studio.tunes.choice });
	const order = $derived(
		all ? studio.queue.songOrder(options) : studio.queue.sectionsOrder(run, options)
	);
	const why = $derived(order && studio.queue.whyNot(order));
	/** What is there may all be the person's own. */
	const isMade = $derived(project.songs.some((s) => s.kind === 'band'));
	const apart = $derived(all ? null : studio.queue.whyNotInPlace(run));
	const unsure = $derived(!all && !apart && (studio.queue.fitFor(run)?.confidence ?? 1) < SURE);
	const count = $derived(studio.setup.values.takes[all ? 'song' : 'sections']);
</script>

{#if job}<JobCard {job} />{/if}

{#if takes.songs.length}
	<section>
		<h3>{t('band.takes')}</h3>
		<TakeList items={rows} entries={entriesFor} moreLabel={(n: number) => t('band.more', { n })} />
		{#if takes.mixed}<p>{t('band.mixed')}</p>{/if}
	</section>
{/if}

<details bind:open={unfolded} ontoggle={() => (stemsView.strengthOpen = unfolded)}>
	<summary>
		<b>{s('strength.title')}</b>
		<span title={summary}>{summary}</span>
		<Icon name="down" size={14} />
	</summary>
	<div class="dials">
		{#each ['style', 'lyrics'] as const as which (which)}
			<Slider
				label={s(`strength.${which}`)}
				value={strength[which]}
				min={STRENGTH_RANGE[which][0]}
				max={STRENGTH_RANGE[which][1]}
				step={0.1}
				rest={rest[which]}
				text={words(which)}
				note={s(`strength.${which}Note`)}
				disabled={locked}
				oninput={(v: number) => pull({ [which]: v })}
				onchange={() => studio.edits.end()}
			/>
		{/each}
	</div>
	<p>
		{all ? s('strength.text') : isOwn ? t('band.ownStrength') : t('band.songStrength')}
		{#if isOwn}
			<button
				type="button"
				class="ghost small"
				disabled={locked}
				onclick={() => studio.edits.setRunStrength(run, null)}
			>
				{t('band.asSong')}
			</button>
		{/if}
	</p>
</details>

<section>
	<h3>
		{all
			? c(isMade ? 'make.songAgain' : 'make.song')
			: sections.length > 1
				? t('band.sectionsAgain', { count: sections.length })
				: takes.songs.length
					? c('make.sectionAgain')
					: t('band.section')}
	</h3>
	{#if all && !isMade}
		<p>{t(studio.setup.canSplit ? 'first.text' : 'first.textWhole')}</p>
	{:else if all}
		<p>{t('band.allNote')}</p>
	{:else if !apart}
		<p>{t('band.inPlace')}</p>
		{#if unsure}<p class="warn"><Icon name="warning" size={14} />{c('make.unsure')}</p>{/if}
	{:else}
		<p>
			{[...apart.map(notInPlaceText), t('band.byItself')].join(' ')}
		</p>
	{/if}
	{#if needsTune}
		<div>
			<span class="label">{c('tune')}</span>
			<Segmented
				label={c('tune')}
				size="s"
				stretch
				options={[
					{ value: 'new', label: c('tune.new'), note: c('tune.newNote') },
					{ value: 'same', label: c('tune.same'), note: c('tune.sameNote') },
					{ value: 'none', label: c('tune.none'), note: c('tune.noneNote') }
				]}
				bind:value={studio.tunes.choice}
			/>
		</div>
	{/if}
	<Takes
		kind={all ? 'song' : 'sections'}
		why={why && refusalText(why)}
		{primary}
		onmake={() => (all ? studio.queue.makeSong(options) : studio.queue.makeSections(run, options))}
	>
		{c('make.takes', { count })}
	</Takes>
</section>

<style>
	section {
		display: grid;
		gap: 12px;
	}
	details + section,
	section + details {
		padding-top: 16px;
		border-top: 1px solid var(--line);
	}
	details[open] {
		display: grid;
		gap: 12px;
	}
	/* what is folded in is one box to the grid: its gap is only above it */
	.dials + p {
		margin-top: 12px;
	}
	summary {
		display: flex;
		align-items: center;
		gap: 10px;
		min-height: 28px;
		font-size: 0.8rem;
		color: var(--muted);
		list-style: none;
		cursor: pointer;
	}
	summary::-webkit-details-marker {
		display: none;
	}
	summary b {
		font-size: 0.88rem;
		font-weight: 650;
		color: var(--text);
	}
	summary span {
		flex: 1;
		overflow: hidden;
		text-align: right;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	details[open] summary span {
		visibility: hidden;
	}
	summary :global(svg) {
		flex: none;
		transition: transform 0.15s;
	}
	details[open] summary :global(svg) {
		transform: rotate(180deg);
	}
	.dials {
		display: grid;
		gap: 12px;
	}
	p {
		font-size: 0.8rem;
		line-height: 1.5;
		color: var(--muted);
	}
	.warn {
		display: flex;
		gap: 7px;
		color: var(--text);
	}
	.warn :global(svg) {
		flex: none;
		margin-top: 3px;
		color: var(--warn);
	}
</style>
