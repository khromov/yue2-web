<!--
	A level in figures that can be typed over: "-6", "+1,5", "off". Up and down go a step, Shift makes
	the steps fine, Enter and leaving it take what was typed, Escape doesn't. The mouse or a finger
	pulls it up and down as well.
-->
<script lang="ts">
	import { tick } from 'svelte';
	import { dbShort } from '../kit/level-text';
	import { dragged } from '../kit/dragged';
	import { readDb } from './db';

	let {
		label,
		value,
		range,
		rest = 0,
		step,
		title,
		quiet = false,
		disabled = false,
		element = $bindable(),
		onset,
		onend
	}: {
		label: string;
		/** dB */
		value: number;
		range: readonly [number, number];
		/** Where it usually is: another value stands out. */
		rest?: number;
		/** Where a key leads; null: not a key for this. */
		step: (db: number, key: string, fine: boolean) => number | null;
		title?: string;
		/** Without a frame until it is pointed at: many of them in a table. */
		quiet?: boolean;
		disabled?: boolean;
		element?: HTMLInputElement;
		onset: (db: number) => void;
		/** Let go: a step to undo. */
		onend: () => void;
	} = $props();

	/** px of a drag for one dB. */
	const PULL = 6;

	/** What is being typed; null: the value is shown. */
	let draft = $state<string | null>(null);
	const atRest = $derived(Math.abs(value - rest) < 0.05);

	function take() {
		if (draft === null) return;
		const db = readDb(draft, range);
		draft = null;
		if (db === null || Math.abs(db - value) < 0.05) return;
		onset(db);
		onend();
	}

	/** What is typed next takes the place of the figures: once they are there. */
	const selectSoon = () => void tick().then(() => element?.select());

	function key(e: KeyboardEvent) {
		if (e.key === 'Enter') {
			take();
			selectSoon();
		} else if (e.key === 'Escape' && draft !== null) {
			// the field's own: nothing around it closes
			e.stopPropagation();
			draft = null;
			selectSoon();
		} else if (e.key === 'ArrowUp' || e.key === 'ArrowDown' || e.key.startsWith('Page')) {
			e.preventDefault();
			const db = step(draft === null ? value : (readDb(draft, range) ?? value), e.key, e.shiftKey);
			draft = null;
			if (db !== null) onset(db);
			selectSoon();
		}
	}

	const pull = dragged(() => {
		// being typed in, the pointer selects text
		if (disabled || document.activeElement === element) return null;
		let exact = value;
		return {
			start() {},
			move(_dx, dy) {
				exact = Math.max(range[0], Math.min(range[1], exact - dy / PULL));
				onset(Math.round(exact * 10) / 10 || 0);
			},
			end(moved) {
				if (moved) onend();
				else element?.focus();
			}
		};
	});
</script>

<input
	bind:this={element}
	type="text"
	inputmode="decimal"
	autocomplete="off"
	spellcheck="false"
	aria-label={label}
	{title}
	{disabled}
	class={{ quiet, moved: !atRest }}
	value={draft ?? dbShort(value)}
	oninput={(e) => (draft = e.currentTarget.value)}
	onfocus={(e) => e.currentTarget.select()}
	onblur={() => {
		take();
		onend();
	}}
	onmousedown={(e) => {
		// it may become a drag: only a press in place begins to type
		if (document.activeElement !== e.currentTarget) e.preventDefault();
	}}
	onkeydown={key}
	{@attach pull}
/>

<style>
	input[type='text'] {
		width: 100%;
		min-width: 0;
		height: 28px;
		padding: 0 4px;
		border-radius: 6px;
		border-color: var(--line);
		background: var(--well);
		box-shadow: none;
		font-family: var(--mono);
		font-size: 0.78rem;
		font-variant-numeric: tabular-nums;
		text-align: center;
		color: var(--muted);
		cursor: ns-resize;
		touch-action: pan-x;
	}
	input[type='text'].quiet {
		color: var(--faint);
	}
	input[type='text'].moved {
		color: var(--text);
	}
	input[type='text'].quiet:not(:focus, :hover:not(:disabled)) {
		border-color: transparent;
		background: transparent;
	}
	input[type='text']:focus {
		cursor: text;
		color: var(--text);
		border-color: var(--signal);
		box-shadow: 0 0 0 3px rgba(214, 255, 60, 0.22);
	}
	/* it can still be read: "Before" shows levels to compare */
	input[type='text']:disabled {
		opacity: 1;
		background: transparent;
		cursor: default;
	}
</style>
