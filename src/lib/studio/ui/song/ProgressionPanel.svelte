<!--
	The library: chords for a whole section, by the part of a song they suit and by mood. Each is
	played with its key, and a press lays it over the section that is selected; with none it is played.
-->
<script lang="ts">
	import { progressionTexts } from '../../i18n/song-progressions';
	import { songTexts } from '../../i18n/song';
	import { commonTexts } from '../../i18n/common';
	import { SECTION_KINDS, type SectionKind } from '../../model';
	import { studio } from '../../state/studio.svelte';
	import { prettyChord } from '../../theory/chords';
	import { keyOf } from '../../theory/keys';
	import {
		applyProgression,
		findProgressions,
		isProgression,
		MOODS,
		progressionChords,
		type Mood,
		type Progression
	} from '../../theory/progressions';
	import Icon from '../kit/Icon.svelte';
	import IconButton from '../kit/IconButton.svelte';
	import { sectionNames } from '../shared/names';
	import { hearChords } from './desk.svelte';

	const { t } = songTexts;
	const { t: c } = commonTexts;
	const { t: g } = progressionTexts;
	const id = $props.id();

	const p = $derived(studio.project);
	const key = $derived(keyOf(p.key));
	/** Where they go: the section selected. None is, none of them is written over. */
	const { section } = $derived(studio.view);
	const at = $derived(studio.view.run?.first ?? 0);
	const names = $derived(sectionNames(p.sections));

	/** null: those for the kind of the section, whichever that is. */
	let asked = $state<SectionKind | 'any' | null>(null);
	const kind = $derived(asked ?? section?.kind ?? 'any');
	let mood = $state<Mood | ''>('');

	const found = $derived(
		findProgressions({
			mode: key.mode,
			kind: kind === 'any' ? undefined : kind,
			mood: mood || undefined
		})
	);
	const nameOf = (x: Progression) => {
		const text = `name.${x.id}`;
		return progressionTexts.has(text) ? g(text) : x.name;
	};
	const chordsOf = (x: Progression) => progressionChords(x, key).map((bar) => bar.map(prettyChord));
	const sample = (x: Progression) => `sample ${x.id}`;
	const hear = (x: Progression) =>
		hearChords(applyProgression(x, key, x.bars.length, p.meter), sample(x));
</script>

<div class="for">
	{#if section}
		<p>{t('progressions.for')} <strong>{names[at]}</strong></p>
	{:else if p.sections.length}
		<div class="choose">
			<p id="{id}-choose">{t('progressions.choose')}</p>
			<div class="sections" role="group" aria-labelledby="{id}-choose">
				{#each p.sections as s, i (s.id)}
					<button type="button" class="small" onclick={() => studio.view.selectSection(s.id)}>
						{names[i]}
					</button>
				{/each}
			</div>
		</div>
	{/if}
	<div class="filters">
		<div>
			<label for="{id}-kind">{t('progressions.kind')}</label>
			<select
				id="{id}-kind"
				value={kind}
				onchange={(e) => (asked = e.currentTarget.value as SectionKind | 'any')}
			>
				<option value="any">{t('progressions.any')}</option>
				{#each SECTION_KINDS as k (k)}<option value={k}>{c(`section.${k}`)}</option>{/each}
			</select>
		</div>
		<div>
			<label for="{id}-mood">{t('progressions.mood')}</label>
			<select id="{id}-mood" bind:value={mood}>
				<option value="">{t('progressions.any')}</option>
				{#each MOODS as m (m)}<option value={m}>{g(`mood.${m}`)}</option>{/each}
			</select>
		</div>
	</div>
</div>

<ul>
	{#each found as x (x.id)}
		{@const playing = studio.transport.previewing === sample(x)}
		{@const chosen =
			section !== null && isProgression(section.chords, x, key, section.bars, p.meter)}
		<li class={{ chosen }}>
			<IconButton
				icon={playing ? 'stop' : 'play'}
				label={playing ? c('stop') : t('progressions.play', { name: nameOf(x) })}
				pressed={playing || undefined}
				onclick={() => hear(x)}
			/>
			<button
				type="button"
				class="use"
				aria-pressed={section ? chosen : undefined}
				disabled={section !== null && !studio.canEdit}
				title={section ? t('progressions.use') : t('progressions.play', { name: nameOf(x) })}
				onclick={() => (section ? studio.edits.applyProgression(section.id, x) : hear(x))}
			>
				<span class="name">
					{nameOf(x)}{#if chosen}<Icon name="check" size={14} />{/if}
				</span>
				<span class="chords">
					{#each chordsOf(x) as bar, i (i)}<span>{bar.join(' ')}</span>{/each}
				</span>
			</button>
		</li>
	{:else}
		<li class="nothing">
			{t('progressions.none')}
			<button
				type="button"
				class="small"
				onclick={() => {
					mood = '';
					asked = 'any';
				}}
			>
				{t('progressions.all')}
			</button>
		</li>
	{/each}
</ul>

<style>
	.choose {
		display: grid;
		gap: 8px;
		line-height: 1.45;
	}
	.sections {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
	}
	.for {
		display: grid;
		gap: 10px;
		font-size: 0.8rem;
		color: var(--muted);
	}
	strong {
		font-weight: 620;
		color: var(--text);
	}
	.filters {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 8px;
	}
	.filters label {
		margin-bottom: 4px;
		font-size: 0.74rem;
	}
	.filters select {
		height: var(--control);
		padding: 0 28px 0 10px;
		border-radius: var(--key-radius);
		box-shadow: none;
		font-size: 0.82rem;
	}
	ul {
		display: grid;
		gap: 2px;
		margin: 0 -8px;
		padding: 0;
		list-style: none;
	}
	li {
		display: flex;
		align-items: center;
		gap: 2px;
		border-radius: 9px;
	}
	li:hover {
		background: var(--panel-2);
	}
	.use,
	.use:hover:not(:disabled) {
		flex: 1;
		display: grid;
		gap: 2px;
		min-width: 0;
		padding: 7px 8px 8px 4px;
		border: 0;
		background: none;
		box-shadow: none;
		text-align: left;
	}
	.use:active:not(:disabled) {
		transform: none;
	}
	.name {
		display: flex;
		align-items: center;
		gap: 6px;
		font-size: 0.84rem;
		font-weight: 600;
		line-height: 1.3;
	}
	.chosen .name {
		color: var(--signal);
	}
	.chords {
		display: flex;
		flex-wrap: wrap;
		gap: 1px 9px;
		font-size: 0.78rem;
		font-weight: 450;
		color: var(--muted);
	}
	.nothing {
		display: grid;
		justify-items: start;
		gap: 10px;
		padding: 12px 8px;
		font-size: 0.82rem;
		color: var(--muted);
	}
</style>
