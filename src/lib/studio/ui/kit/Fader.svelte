<!--
	A level, on the fader of a mixing desk: up and down in dB (taper.ts). Drag it from anywhere (it
	never jumps to the pointer), hold Shift for fine moves, press beside the cap to send it there,
	double-click or Delete for its resting level. Fills the height it is given.
-->
<script lang="ts">
	import { dbShort, dbSpoken } from './level-text';
	import { dragged } from './dragged';
	import { faderLevel, faderPosition, held, levelAfterKey, MARKS, SILENCE, TOP } from './taper';

	let {
		label,
		value = $bindable(0),
		rest = 0,
		marks = true,
		readout = true,
		disabled = false,
		oninput,
		onchange
	}: {
		/** "Drums, level" */
		label: string;
		/** dB; -60 is silence. */
		value?: number;
		/** Where a double click leads. */
		rest?: number;
		/** The scale beside it. */
		marks?: boolean;
		/** The level in figures under it. */
		readout?: boolean;
		disabled?: boolean;
		/** While it moves. */
		oninput?: (db: number) => void;
		/** Once it is let go: a step to undo. */
		onchange?: (db: number) => void;
	} = $props();

	let travel: HTMLElement;
	let cap: HTMLElement;
	let holding = $state(false);
	const at = $derived(faderPosition(value));

	function set(db: number) {
		if (db === value) return;
		value = db;
		oninput?.(db);
	}

	/** Moves there and says it is done. */
	function settle(db: number) {
		const before = value;
		set(db);
		if (db !== before) onchange?.(db);
	}

	const drag = dragged(() => {
		if (disabled) return null;
		const before = value;
		// not rounded and not held at rest: small moves add up
		let place = at;
		let onCap = false;
		return {
			start(e) {
				onCap = e.composedPath().includes(cap);
				holding = true;
			},
			move(_dx, dy, e) {
				place = Math.max(0, Math.min(1, place - dy / travel.clientHeight));
				const db = faderLevel(place);
				set(e.shiftKey ? db : held(db, rest));
			},
			end(moved, e) {
				holding = false;
				if (moved) {
					if (value !== before) onchange?.(value);
				} else if (!onCap && e.type === 'pointerup') {
					const box = travel.getBoundingClientRect();
					settle(held(faderLevel((box.bottom - e.clientY) / box.height), rest));
				}
			}
		};
	});

	function key(e: KeyboardEvent) {
		if (disabled || e.metaKey || e.ctrlKey || e.altKey) return;
		const db = levelAfterKey(value, e.key, e.shiftKey, rest);
		if (db === null) return;
		e.preventDefault();
		settle(db);
	}
</script>

<div class={['fader', { marks, disabled }]}>
	<!-- the padding above and below is the cap's half: its middle can reach both ends -->
	<div
		class={['slider', { holding }]}
		role="slider"
		tabindex={disabled ? -1 : 0}
		aria-label={label}
		aria-orientation="vertical"
		aria-valuemin={SILENCE}
		aria-valuemax={TOP}
		aria-valuenow={value}
		aria-valuetext={dbSpoken(value)}
		aria-disabled={disabled || undefined}
		onkeydown={key}
		ondblclick={() => !disabled && settle(rest)}
		{@attach drag}
	>
		<div class="travel" bind:this={travel}>
			<span class="slot"></span>
			{#if marks}
				{#each MARKS as db (db)}
					<span class={['mark', { zero: db === 0 }]} style:bottom="{faderPosition(db) * 100}%">
						<i></i><b>{db <= SILENCE ? '∞' : Math.abs(db)}</b><i></i>
					</span>
				{/each}
			{/if}
			<span class="cap" bind:this={cap} style:bottom="{at * 100}%"></span>
		</div>
	</div>
	{#if readout}<output class={['value', { moved: value !== rest }]}>{dbShort(value)}</output>{/if}
</div>

<style>
	.fader {
		--cap: 28px;
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 6px;
		height: 100%;
		min-height: 120px;
	}
	.slider {
		flex: 1;
		width: 44px;
		padding: calc(var(--cap) / 2) 0;
		border-radius: 8px;
		cursor: grab;
		touch-action: none;
		user-select: none;
		-webkit-user-select: none;
	}
	.marks .slider {
		width: 60px;
	}
	.holding {
		cursor: grabbing;
	}
	.travel {
		position: relative;
		height: 100%;
	}
	.slot {
		position: absolute;
		/* past the ends: the cap runs in it to the last */
		inset: -7px auto -7px 50%;
		width: 4px;
		margin-left: -2px;
		border-radius: 999px;
		background: var(--well);
		box-shadow:
			inset 0 1px 2px #000,
			0 0 0 1px var(--line-2);
	}

	/* the scale: figures on the left, lines to both sides of the slot */
	.mark {
		position: absolute;
		left: 0;
		right: 0;
		height: 0;
		display: grid;
		grid-template-columns: 14px 1fr 8px;
		align-items: center;
		/* it has no height: figures and lines at the level they are for, not under it */
		align-content: center;
		color: var(--faint);
	}
	.mark b {
		order: -1;
		font-family: var(--mono);
		font-size: 0.62rem;
		font-weight: 500;
		line-height: 1;
		text-align: right;
	}
	.mark i {
		height: 1px;
		background: var(--tick);
	}
	.mark i:first-child {
		width: 6px;
		margin-left: 5px;
	}
	.mark i:last-child {
		margin-right: 1px;
	}
	.zero {
		color: var(--text);
	}
	.zero i {
		background: var(--muted);
	}

	.cap {
		position: absolute;
		left: 50%;
		width: 28px;
		height: var(--cap);
		transform: translate(-50%, 50%);
		border-radius: 5px;
		border: 1px solid #0b0b0d;
		/* a grip: a light face, dark at the edges, the stem's colour across the middle */
		background:
			linear-gradient(var(--stem, var(--text)), var(--stem, var(--text))) center / 100% 3px
				no-repeat,
			linear-gradient(180deg, #46464f 0%, #35353d 34%, #2a2a31 50%, #35353d 66%, #26262c 100%);
		box-shadow:
			inset 0 1px 0 rgba(255, 255, 255, 0.16),
			0 4px 10px rgba(0, 0, 0, 0.7);
	}
	.slider:hover .cap,
	.holding .cap {
		background:
			linear-gradient(var(--stem, var(--text)), var(--stem, var(--text))) center / 100% 3px
				no-repeat,
			linear-gradient(180deg, #53535d 0%, #40404a 34%, #33333b 50%, #40404a 66%, #2e2e35 100%);
	}

	.value {
		min-width: 48px;
		font-family: var(--mono);
		font-size: 0.74rem;
		line-height: 1.3;
		text-align: center;
		color: var(--muted);
	}
	.value.moved {
		color: var(--text);
	}

	.disabled {
		opacity: 0.45;
	}
	.disabled .slider {
		cursor: not-allowed;
	}
</style>
