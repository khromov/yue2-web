<!--
	What could stand on the chosen place: chords that go on well from those before it, the seven of
	the key, and any other. Each is heard while the pointer or the focus rests on it.
-->
<script lang="ts">
	import { progressionTexts } from '../../i18n/song-progressions';
	import { songTexts } from '../../i18n/song';
	import { studio } from '../../state/studio.svelte';
	import { chordTones, parseChord, prettyChord } from '../../theory/chords';
	import { diatonicChords, keyOf } from '../../theory/keys';
	import { contextAt, suggestChords, type Suggestion } from '../../theory/suggest';
	import Empty from '../kit/Empty.svelte';
	import Icon from '../kit/Icon.svelte';
	import IconButton from '../kit/IconButton.svelte';
	import { sectionName } from '../shared/names';
	import ChordKey from './ChordKey.svelte';
	import ChordPicker from './ChordPicker.svelte';
	import { desk, hearChord } from './desk.svelte';
	import { keyText } from './key-text';
	import * as place from './place.svelte';
	import { barsOf, beatOf } from './row';

	const { t } = songTexts;
	const { t: g } = progressionTexts;
	const GROUPS = ['safe', 'colourful', 'bold'] as const;
	const ONE_ROW = { safe: 5, colourful: 5, bold: 5 };

	const p = $derived(studio.project);
	const key = $derived(keyOf(p.key));
	const here = $derived(place.here());
	const chord = $derived(here?.place.chord ?? '');
	const offers = $derived(here && suggestChords(contextAt(p, here.at, here.place.start), ONE_ROW));
	const where = $derived.by(() => {
		if (!here) return '';
		const [first, last] = barsOf(here.place, p.meter);
		const beat = beatOf(here.place, p.meter);
		if (last > first) return t('place.bars', { first, last });
		return beat > 1 ? t('place.beat', { bar: first, beat }) : t('place.bar', { bar: first });
	});

	/** The offer the pointer is on: what is said of it stands below them all. */
	let rested = $state<string | null>(null);
	const about = $derived.by(() => {
		if (!offers) return null;
		const all = GROUPS.flatMap((group) => offers[group]);
		return all.find((o) => o.chord === rested) ?? null;
	});

	function reason(o: Suggestion): string {
		const before = here && here.places.slice(0, here.index).findLast((x) => x.chord)?.chord;
		if (o.reason === 'often')
			return before ? t('why.often', { before: prettyChord(before) }) : t('why.oftenFirst');
		if (o.reason === 'leads-to') return t('why.leads-to', { toward: prettyChord(o.toward ?? '') });
		if (o.reason === 'known') return t('why.known', { name: nameOf(o.progression ?? '') });
		return t(`why.${o.reason}`);
	}
	const nameOf = (id: string) => {
		const text = `name.${id}`;
		return progressionTexts.has(text) ? g(text) : id;
	};
</script>

{#if here && offers}
	<header>
		<div class="title">
			<span class="where">{sectionName(p.sections, here.at)}, {where}</span>
			<button
				type="button"
				class="now"
				disabled={!chord}
				aria-label={chord ? t('chord.hear', { chord: prettyChord(chord) }) : t('chord.none')}
				onclick={() => hearChord(chord)}
			>
				{chord ? prettyChord(chord) : '–'}
			</button>
			<span class="tones">
				{chord ? chordTones(parseChord(chord)!).map(prettyChord).join(' ') : t('chord.none')}
			</span>
		</div>
		<div class="tools">
			<IconButton
				icon="split"
				label={t('chord.split')}
				disabled={!place.canSplit(here) || !studio.canEdit}
				onclick={place.split}
			/>
			<IconButton
				icon="close"
				label={t('chord.clear')}
				disabled={!chord || !studio.canEdit}
				onclick={place.clear}
			/>
		</div>
	</header>
	<div class="offers">
		{#each GROUPS as group (group)}
			{#if offers[group].length}
				<section aria-labelledby="offers-{group}">
					<h4 id="offers-{group}">{t(`group.${group}`)}</h4>
					<div class="keys">
						{#each offers[group] as o (o.chord)}
							<ChordKey
								chord={o.chord}
								chosen={o.chord === chord}
								about={reason(o)}
								onset={place.put}
								onrest={(c: string | null) => (rested = c)}
							/>
						{/each}
					</div>
				</section>
			{/if}
		{/each}
		<p class="about" aria-hidden="true">
			{#if about}<strong>{prettyChord(about.chord)}</strong> {reason(about)}{:else}{t(
					'group.hint'
				)}{/if}
		</p>
	</div>
{:else}
	<Empty title={t('panel.choose')} level={3} small>
		{t('panel.chooseText')}
		{#snippet actions()}
			<button type="button" class="small" onclick={() => (desk.panel = 'progressions')}>
				{t('panel.whole')}
			</button>
		{/snippet}
	</Empty>
{/if}

<section class="own" aria-labelledby="own-chords">
	<h4 id="own-chords">{t('own.title', { key: keyText(key) })}</h4>
	<div class="seven">
		{#each diatonicChords(key) as k (k.chord)}
			<ChordKey
				chord={k.chord}
				under={k.roman.replace('b', '♭')}
				chosen={here !== null && k.chord === chord}
				onset={(c: string) => (here ? place.put(c) : hearChord(c))}
			/>
		{/each}
	</div>
</section>

{#if here}
	<details>
		<summary><Icon name="next" size={14} />{t('any.title')}</summary>
		<ChordPicker {chord} onset={place.put} />
	</details>
{/if}

<style>
	header {
		display: flex;
		align-items: flex-start;
		justify-content: space-between;
		gap: 10px;
	}
	.title {
		display: grid;
		justify-items: start;
		min-width: 0;
	}
	.where,
	.tones {
		font-size: 0.78rem;
		color: var(--muted);
	}
	.tones {
		font-family: var(--mono);
		font-size: 0.74rem;
	}
	.now {
		margin-left: -7px;
		padding: 2px 7px;
		border-color: transparent;
		background: none;
		box-shadow: none;
		font-family: var(--display);
		font-size: 1.7rem;
		font-weight: 650;
		line-height: 1.2;
		letter-spacing: -0.03em;
	}
	.now:hover:not(:disabled) {
		border-color: transparent;
		background: var(--panel-3);
	}
	.now:disabled {
		opacity: 1;
		color: var(--faint);
		cursor: default;
	}
	.tools {
		display: flex;
	}
	.offers {
		display: grid;
		gap: 12px;
	}
	h4 {
		margin: 0 0 6px;
		font-size: 0.78rem;
		font-weight: 600;
		color: var(--muted);
	}
	.keys {
		display: grid;
		grid-template-columns: repeat(5, minmax(0, 1fr));
		gap: 5px;
	}
	.about {
		min-height: 2.9em;
		font-size: 0.78rem;
		line-height: 1.45;
		color: var(--muted);
	}
	.about strong {
		font-weight: 620;
		color: var(--text);
	}
	.own {
		padding-top: 14px;
		border-top: 1px solid var(--line);
	}
	.seven {
		display: grid;
		grid-template-columns: repeat(7, minmax(0, 1fr));
		gap: 4px;
	}
	.seven :global(.key) {
		min-width: 0;
		min-height: 44px;
		padding: 4px 1px;
	}
	details {
		padding-top: 12px;
		border-top: 1px solid var(--line);
	}
	summary {
		display: flex;
		align-items: center;
		gap: 7px;
		min-height: 26px;
		border-radius: 6px;
		font-size: 0.84rem;
		font-weight: 600;
		color: var(--muted);
	}
	summary:hover {
		color: var(--text);
	}
	summary :global(svg) {
		transition: transform 0.15s;
	}
	details[open] > summary :global(svg) {
		transform: rotate(90deg);
	}
	details[open] > summary {
		margin-bottom: 12px;
	}
</style>
