<!--
	A whole number between two bounds: typed, or a step at a time with the keys beside it and the
	arrows. Tempo, bars.
-->
<script lang="ts">
	import { commonTexts } from '../../i18n/common';
	import Icon from './Icon.svelte';

	let {
		label,
		value = $bindable(),
		min,
		max,
		step = 1,
		unit,
		disabled = false,
		onchange
	}: {
		/** "Tempo" */
		label: string;
		value: number;
		min: number;
		max: number;
		/** Of the keys and the arrows; Shift takes ten times that. */
		step?: number;
		/** After the figure: "BPM". */
		unit?: string;
		disabled?: boolean;
		/** A step to undo. */
		onchange?: (value: number) => void;
	} = $props();

	const { t } = commonTexts;

	function set(v: number) {
		const next = Math.max(min, Math.min(max, Math.round(v)));
		if (next === value) return;
		value = next;
		onchange?.(next);
	}

	/** What was typed, if it is a number; otherwise the field goes back. */
	function take(field: HTMLInputElement) {
		const typed = Number(field.value.trim().replace(',', '.'));
		if (field.value.trim() && Number.isFinite(typed)) set(typed);
		field.value = String(value);
	}

	function key(e: KeyboardEvent & { currentTarget: HTMLInputElement }) {
		if (e.key === 'Enter') return take(e.currentTarget);
		const by = { ArrowUp: 1, ArrowDown: -1 }[e.key];
		if (!by) return;
		e.preventDefault();
		take(e.currentTarget);
		set(value + by * step * (e.shiftKey ? 10 : 1));
	}
</script>

<div class={['stepper', { disabled }]} role="group" aria-label={label}>
	<button
		type="button"
		tabindex="-1"
		aria-label={t('less', { what: label })}
		disabled={disabled || value <= min}
		onclick={() => set(value - step)}
	>
		<Icon name="minus" size={14} />
	</button>
	<input
		type="text"
		inputmode="numeric"
		autocomplete="off"
		role="spinbutton"
		aria-label={label}
		aria-valuemin={min}
		aria-valuemax={max}
		aria-valuenow={value}
		aria-valuetext={unit ? `${value} ${unit}` : undefined}
		{value}
		{disabled}
		size={String(max).length}
		onkeydown={key}
		onfocus={(e) => e.currentTarget.select()}
		onblur={(e) => take(e.currentTarget)}
	/>
	{#if unit}<span class="unit" aria-hidden="true">{unit}</span>{/if}
	<button
		type="button"
		tabindex="-1"
		aria-label={t('more', { what: label })}
		disabled={disabled || value >= max}
		onclick={() => set(value + step)}
	>
		<Icon name="plus" size={14} />
	</button>
</div>

<style>
	.stepper {
		display: inline-flex;
		align-items: center;
		height: var(--control);
		border: 1px solid var(--line-2);
		border-radius: var(--key-radius);
		background: var(--bg-2);
	}
	.stepper:hover {
		border-color: #45454f;
	}
	.stepper:has(input:focus-visible) {
		border-color: var(--signal);
		box-shadow: 0 0 0 3px rgba(214, 255, 60, 0.22);
	}
	input,
	input:hover:not(:disabled) {
		width: auto;
		min-width: 2ch;
		padding: 0;
		border: 0;
		background: none;
		box-shadow: none;
		font-family: var(--mono);
		font-size: 0.86rem;
		text-align: center;
		color: var(--text);
		field-sizing: content;
	}
	input:focus-visible {
		border: 0;
		box-shadow: none;
	}
	.unit {
		margin-left: 5px;
		font-size: 0.74rem;
		color: var(--faint);
	}
	button {
		display: grid;
		place-items: center;
		width: 28px;
		height: 100%;
		padding: 0;
		border: 0;
		border-radius: 6px;
		background: none;
		box-shadow: none;
		color: var(--muted);
	}
	button:hover:not(:disabled) {
		background: none;
		color: var(--signal);
	}
	.disabled {
		opacity: 0.5;
	}
</style>
