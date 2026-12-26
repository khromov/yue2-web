<!--
	A chord to be heard and set: it sounds when the pointer or the focus rests on it, and a press puts
	it on the chosen place. `chosen`: it is the one that stands there.
-->
<script lang="ts">
	import { prettyChord } from '../../theory/chords';
	import { studio } from '../../state/studio.svelte';
	import { hearChord, isHeard } from './desk.svelte';
	import { heardOnHover } from './hover';

	let {
		chord,
		under,
		chosen = false,
		about,
		onset,
		onrest
	}: {
		chord: string;
		/** Small, below its name: "iv". */
		under?: string;
		chosen?: boolean;
		/** What more there is to say of it. */
		about?: string;
		onset: (chord: string) => void;
		/** The pointer or the focus is on it; null: no longer. */
		onrest?: (chord: string | null) => void;
	} = $props();

	const hear = () => {
		// not into what plays: crossing the keys would stop it
		if (!isHeard()) hearChord(chord);
	};
</script>

<button
	type="button"
	class={['key', { chosen, sounds: studio.transport.previewing === chord }]}
	style:--n={Math.max(4, prettyChord(chord).length)}
	aria-label={about ? `${prettyChord(chord)}: ${about}` : prettyChord(chord)}
	aria-pressed={chosen}
	onclick={() => onset(chord)}
	onpointerenter={() => onrest?.(chord)}
	onpointerleave={() => onrest?.(null)}
	onfocus={() => onrest?.(chord)}
	onblur={() => onrest?.(null)}
	{@attach heardOnHover(hear)}
>
	<span class="name">{prettyChord(chord)}</span>
	{#if under}<small>{under}</small>{/if}
</button>

<style>
	.key {
		display: inline-grid;
		place-items: center;
		align-content: center;
		min-width: 0;
		min-height: 38px;
		padding: 4px 2px;
		border-radius: 8px;
		container-type: inline-size;
		font-weight: 620;
		line-height: 1.15;
	}
	/* a long name gets smaller, not wider: the keys stand in columns */
	.name {
		font-size: clamp(0.62rem, calc(160cqi / var(--n)), 0.92rem);
	}
	.key.sounds,
	.key.sounds:hover:not(:disabled) {
		border-color: var(--signal-line);
		color: var(--signal);
	}
	.key.chosen,
	.key.chosen:hover:not(:disabled) {
		border-color: var(--signal);
		box-shadow: inset 0 0 0 1px var(--signal);
	}
	small {
		margin-top: 2px;
		font-family: var(--mono);
		font-size: 0.64rem;
		font-weight: 450;
		color: var(--faint);
	}
</style>
