<!--
	Any chord there is: its root on an octave of a piano, which also shows the tones it has, its
	quality, and another note in the bass.
-->
<script lang="ts">
	import { songTexts } from '../../i18n/song';
	import { studio } from '../../state/studio.svelte';
	import { chordName, prettyChord, QUALITIES } from '../../theory/chords';
	import { keyOf, spellInKey } from '../../theory/keys';
	import { noteClass } from '../../theory/notes';
	import { startingChord, tonesOf, withBass, withQuality, withRoot } from './chord-parts';
	import { indexAfterKey } from '../kit/roving';

	let { chord, onset }: { chord: string; onset: (chord: string) => void } = $props();

	const { t } = songTexts;
	const id = $props.id();
	const key = $derived(keyOf(studio.project.key));
	const parts = $derived(startingChord(chord, key));
	const sounding = $derived(tonesOf(parts));
	const root = $derived(noteClass(parts.root)!);
	const BLACK = [1, 3, 6, 8, 10];
	/** Where each key stands: whites side by side, blacks between them. */
	const KEYS = Array.from({ length: 12 }, (_, n) => {
		const whites = [0, 2, 4, 5, 7, 9, 11];
		const black = BLACK.includes(n);
		const before = whites.filter((w) => w < n).length;
		return { n, black, left: ((black ? before - 0.31 : before) / 7) * 100 };
	});

	function onkeydown(e: KeyboardEvent & { currentTarget: HTMLElement }) {
		const next = indexAfterKey(e.key, root, 12);
		if (next === null) return;
		e.preventDefault();
		onset(withRoot(parts, next, key));
		e.currentTarget.querySelector<HTMLElement>(`[data-key="${next}"]`)?.focus();
	}
</script>

<div class="picker">
	<div class="piano" role="radiogroup" tabindex="-1" aria-label={t('any.root')} {onkeydown}>
		{#each KEYS as k (k.n)}
			<button
				type="button"
				role="radio"
				data-key={k.n}
				class={{ black: k.black, root: k.n === root, tone: sounding.tones.has(k.n) }}
				aria-checked={k.n === root}
				aria-label={prettyChord(spellInKey(k.n, key))}
				tabindex={k.n === root ? 0 : -1}
				style:left="{k.left}%"
				onclick={() => onset(withRoot(parts, k.n, key))}
			>
				{#if k.n === root}<span>{prettyChord(parts.root)}</span>{/if}
			</button>
		{/each}
	</div>
	<div class="qualities" role="group" aria-label={t('any.quality')}>
		{#each QUALITIES as q (q)}
			{@const name = chordName({ ...parts, quality: q, bass: null })}
			<button
				type="button"
				class={{ on: q === parts.quality }}
				aria-pressed={q === parts.quality}
				title={t(`quality.${q || 'major'}`)}
				aria-label={t(`quality.${q || 'major'}`)}
				onclick={() => onset(withQuality(parts, q))}
			>
				{prettyChord(name)}
			</button>
		{/each}
	</div>
	<div class="bass">
		<label for="{id}-bass">{t('any.bass')}</label>
		<select
			id="{id}-bass"
			value={parts.bass === null ? '' : String(noteClass(parts.bass))}
			onchange={({ currentTarget: { value } }) =>
				onset(withBass(parts, value === '' ? null : Number(value), key))}
		>
			<option value="">{t('any.asRoot', { root: prettyChord(parts.root) })}</option>
			{#each { length: 12 }, n (n)}
				{#if n !== root}<option value={String(n)}>{prettyChord(spellInKey(n, key))}</option>{/if}
			{/each}
		</select>
	</div>
</div>

<style>
	.picker {
		display: grid;
		gap: 12px;
	}
	.piano {
		position: relative;
		height: 74px;
	}
	.piano button {
		position: absolute;
		top: 0;
		width: calc(100% / 7);
		height: 100%;
		padding: 0 0 5px;
		display: flex;
		align-items: flex-end;
		justify-content: center;
		border: 1px solid var(--bg);
		border-radius: 0 0 6px 6px;
		background: #c9c8cf;
		box-shadow: none;
		color: #111114;
		font-size: 0.72rem;
	}
	.piano button:hover:not(:disabled) {
		border-color: var(--bg);
		background: #e4e3ea;
	}
	.piano button:active:not(:disabled) {
		transform: none;
	}
	.piano .black {
		z-index: 1;
		width: 9%;
		height: 60%;
		background: #1a1a1f;
		color: var(--text);
		font-size: 0.64rem;
	}
	.piano .black:hover:not(:disabled) {
		background: #30303a;
	}
	/* the tones it has: a dot, so that the root alone is the one chosen */
	.piano .tone:not(.root)::after {
		content: '';
		width: 7px;
		height: 7px;
		margin-bottom: 3px;
		border-radius: 50%;
		background: currentColor;
	}
	.piano .root,
	.piano .root:hover:not(:disabled) {
		background: var(--signal);
		color: var(--signal-ink);
	}
	.piano button:focus-visible {
		z-index: 2;
	}
	.qualities {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(70px, 1fr));
		gap: 5px;
	}
	.qualities button {
		min-height: 30px;
		padding: 3px 4px;
		border-radius: 7px;
		font-size: 0.79rem;
	}
	.qualities .on,
	.qualities .on:hover:not(:disabled) {
		border-color: var(--signal);
		box-shadow: inset 0 0 0 1px var(--signal);
	}
	.bass {
		display: flex;
		align-items: center;
		gap: 12px;
	}
	.bass label {
		flex: none;
		margin: 0;
		font-size: 0.8rem;
	}
	.bass select {
		height: var(--control);
		padding-block: 0;
		border-radius: var(--key-radius);
		font-size: 0.84rem;
		box-shadow: none;
	}
</style>
