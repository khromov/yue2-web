<!--
	The takes of a stem in several sections, chosen for all of them with one press. Those that are there
	for a single section are on its clip.
-->
<script lang="ts">
	import { stemsTexts } from '../../i18n/stems';
	import type { Track } from '../../model';
	import { studio } from '../../state/studio.svelte';
	import { usePicks } from './actions';
	import { hearing, listenTo } from './heard-now.svelte';
	import TakeList, { type TakeItem } from './TakeList.svelte';
	import { stemTakes, type StemTake } from './takes';
	import { whenText } from './texts';

	let {
		track,
		name,
		ids,
		all
	}: {
		track: Track;
		name: string;
		/** Of the sections. */
		ids: readonly string[];
		/** They are all there are. */
		all: boolean;
	} = $props();

	const { t } = stemsTexts;

	const takes = $derived(stemTakes(studio.project, track, ids));

	function small({ alone, createdAt, picks }: StemTake): string {
		const from = t(alone ? 'origin.solo' : 'origin.split');
		const where =
			picks.length < takes.clips
				? t('stem.inSections', { count: picks.length, all: takes.clips })
				: whenText(createdAt);
		return `${from}, ${where}`;
	}

	const rows = $derived(
		takes.list.map((take, i): TakeItem => {
			const n = i + 1;
			const heard = studio.transport.isAuditioned(take.alone ? take.songId : take.picks[0].takeId);
			return {
				id: take.songId,
				small: small(take),
				plays: take.plays,
				heard,
				listenLabel: heard
					? t('take.stop', { n })
					: t(take.alone ? 'band.listen' : 'stem.listenFirst', { n }),
				onlisten: () => void studio.transport.listen(listenTo(take, ids)),
				useLabel: t(all ? 'stem.useAll' : 'stem.useHere', { n }),
				onuse: () => usePicks(take.picks)
			};
		})
	);
</script>

{#if takes.list.length > 1 || (takes.list.length && takes.mixed)}
	<section>
		<h3>{t('stem.takes', { name })}</h3>
		<TakeList items={rows} />
		<p>
			{#if takes.mixed && !hearing.now}{t('stem.mixed')}{:else}
				{t(all ? 'stem.pressAll' : 'stem.pressHere')}{/if}
		</p>
	</section>
{/if}

<style>
	section {
		display: grid;
		gap: 12px;
	}
	p {
		font-size: 0.8rem;
		line-height: 1.5;
		color: var(--muted);
	}
</style>
