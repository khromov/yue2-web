<!--
	The part of a section's tune that lies on one line of bars, under its chords: a small outline, and
	a press opens the piano roll. A guide tune's is fainter: nobody wrote it.
-->
<script lang="ts">
	import { songTexts } from '../../i18n/song';
	import { beatsPerBar, type StemKind } from '../../model';
	import type { SectionTune } from '../../state/tunes.svelte';
	import { studio } from '../../state/studio.svelte';
	import Icon from '../kit/Icon.svelte';
	import { notesOnLine, rangeOf } from './outline';
	import type { Line } from './row';

	let {
		tune,
		line,
		name,
		kind,
		onopen
	}: {
		tune: SectionTune;
		line: Line;
		/** "Verse 2" */
		name: string;
		/** Who sings or plays it. */
		kind: StemKind;
		onopen: () => void;
	} = $props();

	const { t } = songTexts;
	const own = $derived(tune.from === 'own');
	const meter = $derived(studio.project.meter);
	const beats = $derived(line.bars * beatsPerBar(meter));
	const { low, high } = $derived(rangeOf(tune.notes));
	const share = (b: number) => `${(b / beats) * 100}%`;
</script>

<button
	type="button"
	class={['outline', { guide: !own }]}
	data-stem={kind}
	aria-label={t('tune.open', { name })}
	title={t('tune.open', { name })}
	tabindex={line.bar === 0 ? 0 : -1}
	onclick={onopen}
>
	{#each notesOnLine(tune.notes, line, meter) as n (n.index)}
		<i
			style:left={share(n.from)}
			style:width={share(n.to - n.from)}
			style:top="{((high - n.pitch) / Math.max(1, high - low)) * 100}%"
		></i>
	{/each}
	{#if line.bar === 0}
		<span class="what">
			<Icon name="edit" size={13} />{t(own ? 'tune.own' : 'tune.guide')}
		</span>
	{/if}
</button>

<style>
	.outline {
		position: relative;
		display: block;
		width: 100%;
		height: 30px;
		margin-top: 4px;
		padding: 0;
		border: 1px solid transparent;
		border-radius: 7px;
		background: none;
		box-shadow: none;
	}
	.outline:hover:not(:disabled) {
		border-color: var(--line-2);
		background: var(--stem-fill);
	}
	.outline:active:not(:disabled) {
		transform: none;
	}
	.outline i {
		position: absolute;
		height: 3px;
		min-width: 3px;
		border-right: 1.5px solid var(--panel);
		border-radius: 2px;
		background: var(--stem);
	}
	/* what the marks are, said when somebody looks at them */
	.what {
		position: absolute;
		top: 4px;
		right: 5px;
		display: flex;
		align-items: center;
		gap: 6px;
		padding: 2px 8px;
		border-radius: 5px;
		background: var(--panel-3);
		font-size: 0.74rem;
		font-weight: 500;
		line-height: 1.4;
		opacity: 0;
		transition: opacity 0.12s;
	}
	.outline:hover .what,
	.outline:focus-visible .what {
		opacity: 1;
	}
	.outline.guide i {
		opacity: 0.5;
	}
</style>
