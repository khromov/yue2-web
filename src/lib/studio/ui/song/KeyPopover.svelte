<!--
	The key: its name, and the song moved to another one. The chords and tunes go along unless told to
	stay, for whoever only wants to call the key by its right name.
-->
<script lang="ts">
	import { songTexts } from '../../i18n/song';
	import { studio } from '../../state/studio.svelte';
	import { commonKeys, keyOf, relativeKey, transposeKey, type Mode } from '../../theory/keys';
	import Icon from '../kit/Icon.svelte';
	import IconButton from '../kit/IconButton.svelte';
	import { indexAfterKey } from '../kit/roving';
	import Popover from '../kit/Popover.svelte';
	import Segmented from '../kit/Segmented.svelte';
	import { prettyChord } from '../../theory/chords';
	import { keyText } from './key-text';

	const { t } = songTexts;
	const id = $props.id();
	let open = $state(false);
	let along = $state(true);

	const key = $derived(keyOf(studio.project.key));
	const keys = $derived(commonKeys(key.mode));
	/** Another name for the same tones is the same key here. */
	const at = $derived(keys.findIndex((k) => k.name === key.name));

	function take(name: string) {
		if (along) studio.edits.transpose(name);
		else studio.edits.setKey(name);
	}

	/** The relative key: the same seven notes and chords, with another one for a home. */
	function setMode(mode: Mode) {
		if (mode !== key.mode) studio.edits.setKey(relativeKey(key).name);
	}

	function onkeydown(e: KeyboardEvent & { currentTarget: HTMLElement }) {
		const next = indexAfterKey(e.key, at, keys.length);
		if (next === null) return;
		e.preventDefault();
		take(keys[next].name);
		e.currentTarget.querySelectorAll('button')[next].focus();
	}
</script>

<Popover label={t('key.title')} bind:open>
	{#snippet trigger(props)}
		<button type="button" class="open" {...props}>
			{keyText(key)}<Icon name="down" size={14} />
		</button>
	{/snippet}
	<div class="keys">
		<Segmented
			label={t('key.mode')}
			options={[
				{ value: 'major', label: t('key.major') },
				{ value: 'minor', label: t('key.minor') }
			]}
			value={key.mode}
			stretch
			disabled={!studio.canEdit}
			onchange={setMode}
		/>
		<div class="grid" role="radiogroup" tabindex="-1" aria-label={t('key.title')} {onkeydown}>
			{#each keys as k, i (k.name)}
				<button
					type="button"
					role="radio"
					aria-checked={i === at}
					aria-label={keyText(k)}
					class={{ on: i === at }}
					tabindex={i === Math.max(0, at) ? 0 : -1}
					disabled={!studio.canEdit}
					onclick={() => take(k.name)}
				>
					{prettyChord(k.name)}
				</button>
			{/each}
		</div>
		<div class="shift">
			<span>{t('key.shift')}</span>
			<IconButton
				icon="minus"
				label={t('key.down')}
				face
				disabled={!studio.canEdit}
				onclick={() => studio.edits.transpose(transposeKey(key, -1).name)}
			/>
			<IconButton
				icon="plus"
				label={t('key.up')}
				face
				disabled={!studio.canEdit}
				onclick={() => studio.edits.transpose(transposeKey(key, 1).name)}
			/>
		</div>
		<label class="along" for="{id}-along">
			<input id="{id}-along" type="checkbox" bind:checked={along} />
			<span>{t('key.along')}</span>
		</label>
	</div>
</Popover>

<style>
	.open {
		display: inline-flex;
		align-items: center;
		gap: 8px;
		height: var(--control);
		padding: 0 11px;
		border-radius: var(--key-radius);
		background: var(--bg-2);
		box-shadow: none;
		font-size: 0.86rem;
		white-space: nowrap;
	}
	.open:hover:not(:disabled) {
		border-color: #45454f;
		background: var(--bg-2);
	}
	.open :global(svg) {
		color: var(--faint);
	}
	.keys {
		display: grid;
		gap: 14px;
		width: 280px;
	}
	.grid {
		display: grid;
		grid-template-columns: repeat(6, 1fr);
		gap: 5px;
	}
	.grid button {
		height: 38px;
		padding: 0;
		border-radius: 8px;
		font-size: 0.88rem;
	}
	.grid button.on,
	.grid button.on:hover:not(:disabled) {
		border-color: var(--signal);
		box-shadow: inset 0 0 0 1px var(--signal);
	}
	.shift {
		display: flex;
		align-items: center;
		gap: 5px;
		font-size: 0.82rem;
		color: var(--muted);
	}
	.shift span {
		flex: 1;
	}
	.along {
		display: flex;
		align-items: center;
		gap: 9px;
		margin: 0;
		font-weight: 500;
		cursor: pointer;
	}
</style>
