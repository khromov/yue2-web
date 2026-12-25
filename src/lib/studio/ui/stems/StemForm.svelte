<!-- To have the studio play one stem alone: from which notes, in which words, how many takes. -->
<script lang="ts">
	import { commonTexts } from '../../i18n/common';
	import { stemsTexts } from '../../i18n/stems';
	import type { Track } from '../../model';
	import type { Run } from '../../make/jobs';
	import { soloStyle } from '../../make/takes';
	import { studio } from '../../state/studio.svelte';
	import { refusalText } from '../../state/texts';
	import { DENSITIES, lineFor, type Density } from '../../theory/lines';
	import Segmented from '../kit/Segmented.svelte';
	import { trackNames } from '../shared/names';
	import { chosenNotes, noteSources, notesFor } from './note-sources';
	import { stemsView, type NotesFrom } from './stems-view.svelte';
	import Takes from './Takes.svelte';

	let { track, run, primary }: { track: Track; run: Run; primary: boolean } = $props();

	const { t } = stemsTexts;
	const { t: c } = commonTexts;
	const id = $props.id();
	const project = $derived(studio.project);
	const line = $derived(lineFor(track.kind));

	const sources = $derived(noteSources(project, run, track.id));
	const canKeep = $derived(notesFor(project, track, run, 'own') !== null);
	const chosen = $derived(stemsView.madeFrom(track.id));
	const { from, notes } = $derived(chosenNotes(project, track, run, chosen));
	const source = $derived(
		typeof from === 'object' ? sources.find((s) => s.trackId === from.trackId) : undefined
	);
	const order = $derived(notes && studio.queue.stemOrder(track.id, run, { notes }));
	const refusal = $derived(order && studio.queue.whyNot(order));
	const why = $derived(!notes ? t('notes.first') : refusal && refusalText(refusal));

	const valueOf = (f: NotesFrom) => (typeof f === 'object' ? `track ${f.trackId}` : f);
	function choose(value: string) {
		const next: NotesFrom = value.startsWith('track ')
			? { trackId: value.slice(6) }
			: (value as 'chords' | 'own');
		stemsView.notesFrom.set(track.id, next);
	}
	const nameOf = (trackId: string) => {
		const other = project.tracks.find((x) => x.id === trackId);
		return other ? trackNames(studio.project.tracks)[other.id] : '';
	};
</script>

<div class="form">
	{#if line !== 'drums'}
		<div>
			<label for="{id}-notes">{t('form.notes')}</label>
			<select id="{id}-notes" value={valueOf(from)} onchange={(e) => choose(e.currentTarget.value)}>
				<option value="chords">
					{track.kind === 'vocals' ? t('notes.tune') : t('notes.chords')}
				</option>
				{#if canKeep}<option value="own">{t('notes.own')}</option>{/if}
				{#each sources as s (s.trackId)}
					<option value={valueOf({ trackId: s.trackId })}>
						{t('notes.track', { name: nameOf(s.trackId) })}
					</option>
				{/each}
			</select>
			{#if source && !source.notes}
				<p>
					{t('notes.unheard', { count: source.unheard.length })}
					<button
						type="button"
						class="ghost small"
						onclick={() => source.unheard.forEach((takeId) => studio.queue.findNotes(takeId))}
					>
						{t('notes.find')}
					</button>
				</p>
			{:else if notes?.from === 'take'}
				<p>{t('notes.listens')}</p>
			{/if}
		</div>
		{#if from === 'chords' && track.kind !== 'vocals'}
			<div>
				<span class="label">{t('form.density')}</span>
				<Segmented
					label={t('form.density')}
					size="s"
					stretch
					options={DENSITIES.map((value) => ({ value, label: t(`density.${value}`) }))}
					value={chosen.density}
					onchange={(d: Density) => stemsView.density.set(track.id, d)}
				/>
			</div>
		{/if}
	{/if}
	<div>
		<label for="{id}-style">{t('form.style')}</label>
		<input
			id="{id}-style"
			type="text"
			autocomplete="off"
			spellcheck="false"
			lang="en"
			disabled={!studio.canEdit}
			value={track.style}
			placeholder={soloStyle(track.kind, project.style)}
			oninput={(e) => studio.edits.setTrackStyle(track.id, e.currentTarget.value)}
			onblur={() => studio.edits.end()}
		/>
	</div>
	{#if studio.setup.canSplit}
		<label class="check">
			<input
				type="checkbox"
				checked={studio.setup.values.clean}
				onchange={(e) => studio.setup.set({ clean: e.currentTarget.checked })}
			/>
			<span>
				{t('form.clean')}
				<small>{t('form.cleanNote')}</small>
			</span>
		</label>
	{/if}
	<Takes kind="stem" {why} {primary} onmake={() => order && studio.queue.add(order)}>
		{c('make.takes', { count: studio.setup.values.takes.stem })}
	</Takes>
	<p>{t('form.aloneNote')}</p>
</div>

<style>
	.form {
		display: grid;
		gap: 14px;
	}
	select,
	input[type='text'] {
		padding: 7px 10px;
		font-size: 0.84rem;
	}
	select {
		padding-right: 34px;
	}
	.check {
		display: flex;
		align-items: flex-start;
		gap: 9px;
		margin: 0;
		font-size: 0.84rem;
		font-weight: 500;
		color: var(--text);
		cursor: pointer;
	}
	.check input {
		margin-top: 2px;
	}
	.check span {
		display: grid;
		line-height: 1.4;
	}
	small,
	p {
		font-size: 0.78rem;
		font-weight: 400;
		line-height: 1.5;
		color: var(--muted);
	}
	div > p {
		margin-top: 6px;
	}
	.form > p {
		margin-top: -6px;
	}
</style>
