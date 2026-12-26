<!--
	One thing in the headphones: its sign and name, how loud (the meter runs in the slot of its fader),
	and whether it is heard at all.
-->
<script lang="ts">
	import type { Level } from '../../audio/meters';
	import type { StemKind } from '../../model';
	import { recordTexts } from '../../i18n/record';
	import Icon from '../kit/Icon.svelte';
	import IconButton from '../kit/IconButton.svelte';
	import type { IconName } from '../kit/icons';
	import LevelMeter from '../kit/LevelMeter.svelte';
	import { dbSpoken } from '../kit/level-text';
	import { faderLevel, faderPosition } from '../kit/taper';

	let {
		name,
		icon,
		stem,
		db,
		top = 6,
		on,
		why,
		read,
		running = false,
		onlevel,
		onswitch
	}: {
		name: string;
		icon: IconName;
		/** For its colour; grey without. */
		stem?: StemKind;
		/** null: it has no level to set. */
		db: number | null;
		/** The loudest it goes, dB. */
		top?: number;
		on: boolean;
		/** Why it isn't heard now, whatever the switch says. */
		why?: string | null;
		read?: () => Level;
		running?: boolean;
		onlevel?: (db: number) => void;
		onswitch: (on: boolean) => void;
	} = $props();

	const { t } = recordTexts;
	const most = $derived(faderPosition(top));
</script>

<div class={['row', { off: !on || why }]} data-stem={stem}>
	<span class="name" title={name}>
		<Icon name={icon} size={16} /><span>{name}</span>
	</span>
	{#if db !== null}
		<span class="slot">
			{#if read}
				<span class="meter"><LevelMeter {read} {running} lying /></span>
			{:else}
				<span class="rail"></span>
			{/if}
			<input
				type="range"
				autocomplete="off"
				min="0"
				max={most}
				step="0.005"
				value={faderPosition(db)}
				disabled={!on}
				aria-label={t('hear.level', { what: name })}
				aria-valuetext={dbSpoken(db)}
				title={dbSpoken(db)}
				oninput={(e) => onlevel?.(faderLevel(Number(e.currentTarget.value)))}
				ondblclick={() => onlevel?.(0)}
			/>
		</span>
	{:else}
		<span></span>
	{/if}
	<IconButton
		size="s"
		icon={on && !why ? 'sound' : 'mute'}
		label={t('hear.switch', { what: name })}
		pressed={on}
		tone="quiet"
		class="switch"
		onclick={() => onswitch(!on)}
	/>
</div>

<style>
	.row {
		display: grid;
		grid-template-columns: 124px minmax(0, 1fr) 24px;
		align-items: center;
		gap: 10px;
		height: 30px;
	}
	.name {
		display: flex;
		align-items: center;
		gap: 8px;
		min-width: 0;
		font-size: 0.8rem;
	}
	.name > :global(svg) {
		color: var(--stem, var(--muted));
	}
	.name span {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.off .name {
		color: var(--faint);
	}
	.off .slot {
		opacity: 0.45;
	}
	.slot {
		position: relative;
		display: block;
		height: 24px;
	}
	.meter,
	.rail {
		position: absolute;
		inset: 7px 0;
	}
	.rail {
		inset: 9px 0;
		border-radius: 4px;
		background: var(--well);
		box-shadow: 0 0 0 1px var(--line);
	}
	input {
		position: absolute;
		inset: 0;
		height: 24px;
	}
	input::-webkit-slider-runnable-track {
		height: 24px;
		background: none;
	}
	input::-moz-range-track,
	input::-moz-range-progress {
		background: none;
	}
	/* the cap of a small fader */
	input::-webkit-slider-thumb {
		width: 11px;
		height: 20px;
		margin-top: 2px;
		border: 1px solid #000;
		border-radius: 3px;
		background: linear-gradient(90deg, #3a3a43 0 4px, var(--stem, #d8d8de) 4px 5px, #3a3a43 5px);
		box-shadow: inset 0 0 0 1px #5a5a66;
	}
	input::-moz-range-thumb {
		width: 11px;
		height: 20px;
		border: 1px solid #000;
		border-radius: 3px;
		background: linear-gradient(90deg, #3a3a43 0 4px, var(--stem, #d8d8de) 4px 5px, #3a3a43 5px);
		box-shadow: inset 0 0 0 1px #5a5a66;
	}
	input:hover::-webkit-slider-thumb {
		transform: none;
	}
	.row :global(.switch.on),
	.row :global(.switch.on:hover:not(:disabled)) {
		border-color: transparent;
		background: transparent;
		color: var(--text);
	}
	.row :global(.switch) {
		color: var(--faint);
	}
</style>
