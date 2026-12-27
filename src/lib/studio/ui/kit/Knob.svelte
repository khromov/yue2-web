<!--
	A small turning control, for left and right in the stereo picture and other things set once. Drag
	up or right to turn it on, Shift for fine moves, double-click or Delete for its resting value. The
	lit arc is how far it is from rest.
-->
<script lang="ts">
	import { dragged } from './dragged';
	import { angleOf, arcPath, fullArc, onCircle, onStep, valueAfterKey } from './turn';

	let {
		label,
		value = $bindable(0),
		min = -1,
		max = 1,
		step = 0.01,
		rest = 0,
		size = 34,
		spoken,
		short,
		disabled = false,
		oninput,
		onchange
	}: {
		/** "Drums, left and right" */
		label: string;
		value?: number;
		min?: number;
		max?: number;
		step?: number;
		rest?: number;
		/** px */
		size?: number;
		/** The value said aloud: panSpoken (level-text.ts) for left and right. */
		spoken: (value: number) => string;
		/** The value written under it, if it should be. */
		short?: (value: number) => string;
		disabled?: boolean;
		oninput?: (value: number) => void;
		/** Once it is let go: a step to undo. */
		onchange?: (value: number) => void;
	} = $props();

	/** px for the whole way round. */
	const WAY = 160;

	const range = $derived({ min, max, step });
	const angle = $derived(angleOf(value, range));

	function set(v: number) {
		if (v === value) return;
		value = v;
		oninput?.(v);
	}

	function settle(v: number) {
		const before = value;
		set(v);
		if (v !== before) onchange?.(v);
	}

	const drag = dragged(() => {
		if (disabled) return null;
		const before = value;
		let exact = value;
		return {
			start() {},
			move(dx, dy, e) {
				const span = max - min;
				exact = Math.max(min, Math.min(max, exact + ((dx - dy) / WAY) * span));
				// near rest it stays there, unless it is turned finely
				set(!e.shiftKey && Math.abs(exact - rest) < span * 0.025 ? rest : onStep(exact, range));
			},
			end() {
				if (value !== before) onchange?.(value);
			}
		};
	});

	function key(e: KeyboardEvent) {
		if (disabled || e.metaKey || e.ctrlKey || e.altKey) return;
		const v = valueAfterKey(value, e.key, e.shiftKey, rest, range);
		if (v === null) return;
		e.preventDefault();
		settle(v);
	}
</script>

<div class={['knob', { disabled }]} style:--size="{size}px">
	<div
		class="turn"
		role="slider"
		tabindex={disabled ? -1 : 0}
		aria-label={label}
		aria-valuemin={min}
		aria-valuemax={max}
		aria-valuenow={value}
		aria-valuetext={spoken(value)}
		aria-disabled={disabled || undefined}
		onkeydown={key}
		ondblclick={() => !disabled && settle(rest)}
		{@attach drag}
	>
		<svg viewBox="-20 -20 40 40" aria-hidden="true">
			<path class="way" d={fullArc(17)} />
			<path class="lit" d={arcPath(angleOf(rest, range), angle, 17)} />
			<circle class="face" r="12" />
			<path class="hand" d="M{onCircle(angle, 4.5)}L{onCircle(angle, 10)}" />
		</svg>
	</div>
	{#if short}<output class={['value', { moved: value !== rest }]}>{short(value)}</output>{/if}
</div>

<style>
	.knob {
		display: inline-flex;
		flex-direction: column;
		align-items: center;
		gap: 3px;
	}
	.turn {
		width: var(--size);
		height: var(--size);
		border-radius: 50%;
		cursor: ns-resize;
		touch-action: none;
		user-select: none;
		-webkit-user-select: none;
	}
	svg {
		display: block;
		width: 100%;
		height: 100%;
	}
	path {
		fill: none;
		stroke-linecap: round;
	}
	.way {
		stroke: var(--line-2);
		stroke-width: 3;
	}
	.lit {
		stroke: var(--signal);
		stroke-width: 3;
	}
	.face {
		fill: #2c2c34;
		stroke: #4a4a55;
		stroke-width: 1;
	}
	.turn:hover .face {
		fill: #373740;
	}
	.hand {
		stroke: var(--text);
		stroke-width: 2.4;
	}
	.value {
		font-family: var(--mono);
		font-size: 0.7rem;
		line-height: 1.2;
		color: var(--muted);
	}
	.value.moved {
		color: var(--text);
	}
	.disabled {
		opacity: 0.45;
	}
	.disabled .turn {
		cursor: not-allowed;
	}
</style>
