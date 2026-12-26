<!-- A MIDI file: which of its tracks come into the song and as what, from which bar on. -->
<script lang="ts">
	import { untrack } from 'svelte';
	import { studio } from '../../state/studio.svelte';
	import { commonTexts } from '../../i18n/common';
	import { filesTexts } from '../../i18n/files';
	import { beatsPerBar } from '../../model';
	import type { MidiPick } from '../../state/placing';
	import { kindOf } from '../../state/placing';
	import Dialog from '../kit/Dialog.svelte';
	import IconButton from '../kit/IconButton.svelte';
	import StemName from '../kit/StemName.svelte';
	import { arrivals, type MidiArrival } from './bring.svelte';
	import { sameNotes, usualPicks, wholeTempo, withMidi } from './files';
	import { sectionNames } from './names';
	import NoteStrip from './NoteStrip.svelte';

	let { midi, onclose }: { midi: MidiArrival; onclose: () => void } = $props();

	const { t } = filesTexts;
	const { t: c } = commonTexts;
	const { transport } = studio;
	const p = $derived(studio.project);

	let open = $state(true);
	let picks = $state<(MidiPick['to'] | '')[]>(
		untrack(() => {
			const usual = usualPicks(midi.file.tracks).map((x) => x.to);
			if (!midi.tune) return usual;
			const line = Math.max(0, usual.indexOf('tune'));
			return usual.map((_, i) => (i === line ? 'tune' : ''));
		})
	);
	const { starts } = studio;
	const names = $derived(sectionNames(p.sections));
	const bar = $derived(beatsPerBar(p.meter));
	/** Quarter notes from the song's start where it begins. */
	let at = $state(untrack(() => midi.at ?? starts[studio.view.run?.first ?? 0] ?? 0));
	/** Where it was dropped, when that is not where a section begins. */
	const between = untrack(() => (starts.slice(0, -1).includes(at) ? null : at));
	/** Into an empty song it brings its own. */
	let useTempo = $state(
		!studio.project.songs.length && !studio.project.tracks.some((x) => x.clips.length)
	);
	let useKey = $state(false);

	const tempo = $derived(wholeTempo(midi.file.tempo));
	const otherTempo = $derived(tempo !== p.tempo);
	const otherKey = $derived(!!midi.file.key && !sameNotes(midi.file.key, p.key));
	const some = $derived(picks.some(Boolean));

	function over() {
		transport.stopPreview();
		onclose();
	}

	function bring() {
		open = false;
		studio.edit('import', (q) =>
			withMidi(q, midi.file, {
				picks: picks.map((x) => x || null),
				at,
				trackId: midi.trackId,
				tempo: useTempo && otherTempo ? tempo : null,
				key: useKey && otherKey ? midi.file.key : null
			})
		);
	}
</script>

<Dialog title={t('midi.title')} bind:open size="l" onclose={over}>
	<p class="file">
		<b>{midi.name}</b>
		{#if arrivals.count.of > 1}<span class="of">{t('fit.of', arrivals.count)}</span>{/if}
		<span>{t('midi.line', { tempo, count: midi.file.tracks.length })}</span>
	</p>
	<ul>
		{#each midi.file.tracks as track, i (i)}
			{@const name = `midi ${i}`}
			{@const kind = kindOf(track.instrument)}
			{@const title = track.name || t('midi.track', { n: i + 1 })}
			<li data-stem={kind} class={{ out: !picks[i] }}>
				<IconButton
					icon={transport.previewing === name ? 'stop' : 'play'}
					label={t('midi.listen', { track: title })}
					onclick={() =>
						transport.previewNotes(track.notes, name, {
							instrument: track.instrument,
							tempo: useTempo ? tempo : p.tempo
						})}
				/>
				<span class="who"><StemName {kind} name={title} /></span>
				<span class="strip"><NoteStrip notes={track.notes} beats={midi.file.beats} /></span>
				<select aria-label={t('midi.as', { track: title })} bind:value={picks[i]}>
					<option value="track">{t('midi.asTrack', { instrument: c(`stem.${kind}`) })}</option>
					<option value="tune">{t('midi.asTune')}</option>
					<option value="">{t('midi.leaveOut')}</option>
				</select>
			</li>
		{/each}
	</ul>
	<div class="where">
		{#if names.length}
			<label for="midi-at">{t('midi.from')}</label>
			<select id="midi-at" bind:value={at}>
				{#if between !== null}
					<option value={between}>{t('midi.bar', { bar: Math.floor(between / bar) + 1 })}</option>
				{/if}
				{#each names as name, i (i)}<option value={starts[i]}>{name}</option>{/each}
			</select>
		{/if}
		{#if otherTempo}
			<label class="tick">
				<input type="checkbox" bind:checked={useTempo} />
				<span>{t('midi.useTempo', { tempo, now: p.tempo })}</span>
			</label>
		{/if}
		{#if otherKey}
			<label class="tick">
				<input type="checkbox" bind:checked={useKey} />
				<span>{t('fit.moveKey', { key: midi.file.key ?? '' })}</span>
			</label>
		{/if}
	</div>
	{#if picks.includes('tune')}<p class="hint">{t('midi.tuneNote')}</p>{/if}

	{#snippet actions()}
		<button type="button" onclick={() => (open = false)}>{c('cancel')}</button>
		<button type="button" class="primary" disabled={!some} onclick={bring}>
			{t('midi.bring')}
		</button>
	{/snippet}
</Dialog>

<style>
	.file {
		display: flex;
		flex-wrap: wrap;
		gap: 4px 14px;
		color: var(--muted);
	}
	.file b {
		font-weight: 600;
		color: var(--text);
		overflow-wrap: anywhere;
	}
	ul {
		display: grid;
		gap: 6px;
		margin: 14px 0 18px;
		padding: 0;
		list-style: none;
	}
	li {
		display: grid;
		grid-template-columns: 32px minmax(90px, 170px) minmax(0, 1fr) 210px;
		align-items: center;
		gap: 10px;
		min-height: 44px;
		font-size: 0.86rem;
	}
	.who {
		display: grid;
		min-width: 0;
	}
	.strip {
		height: 34px;
		padding: 0 6px;
		border-radius: 7px;
		background: var(--stem-fill);
		color: var(--stem);
	}
	.out .strip,
	.out .who {
		opacity: 0.4;
	}
	li select,
	.where select {
		height: 34px;
		padding-block: 0;
		font-size: 0.82rem;
	}
	.where {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 10px 12px;
		padding-top: 16px;
		border-top: 1px solid var(--line);
	}
	.where label {
		margin: 0;
	}
	.where select {
		width: auto;
		margin-right: 12px;
	}
	.where .tick {
		display: flex;
		align-items: center;
		gap: 9px;
		font-weight: 500;
		color: var(--text);
	}
	@media (max-width: 760px) {
		li {
			grid-template-columns: 32px 1fr 1fr;
		}
		.strip {
			display: none;
		}
	}
</style>
