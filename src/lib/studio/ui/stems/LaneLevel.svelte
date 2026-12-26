<!--
	A track's level at hand in its lane: a small fader lying over the track's meter, on the scale of the
	desk's faders (kit/taper.ts). The same drag, keys and double click as there.
-->
<script lang="ts">
	import type { Level } from '../../audio/meters';
	import { dragged } from '../kit/dragged';
	import { dbShort, dbSpoken } from '../kit/level-text';
	import LevelMeter from '../kit/LevelMeter.svelte';
	import { besideFader } from '../levels/ladder';
	import { faderLevel, faderPosition, held, levelAfterKey, SILENCE, TOP } from '../kit/taper';

	let {
		label,
		value,
		read,
		running,
		disabled = false,
		oninput,
		onchange
	}: {
		label: string;
		/** dB */
		value: number;
		read: () => Level;
		running: boolean;
		disabled?: boolean;
		oninput: (db: number) => void;
		/** Once it is let go. */
		onchange: () => void;
	} = $props();

	let travel: HTMLElement;
	const at = $derived(faderPosition(value));

	const drag = dragged(() => {
		if (disabled) return null;
		let place = at;
		return {
			start: () => {},
			move(dx, _dy, e) {
				place = Math.max(0, Math.min(1, place + dx / travel.clientWidth));
				const db = faderLevel(place);
				oninput(e.shiftKey ? db : held(db, 0));
			},
			end(moved, e) {
				// a press beside the cap sends it there
				if (!moved) {
					const box = travel.getBoundingClientRect();
					const to = (e.clientX - box.left) / box.width;
					if (Math.abs(to - at) * box.width > 8) oninput(faderLevel(to));
				}
				onchange();
			}
		};
	});

	function key(e: KeyboardEvent) {
		if (disabled || e.metaKey || e.ctrlKey || e.altKey) return;
		const next = levelAfterKey(value, e.key, e.shiftKey, 0);
		if (next === null) return;
		e.preventDefault();
		oninput(next);
	}
</script>

<div class="level">
	<div
		class={['slider', { disabled }]}
		role="slider"
		tabindex={disabled ? -1 : 0}
		aria-label={label}
		aria-valuemin={SILENCE}
		aria-valuemax={TOP}
		aria-valuenow={value}
		aria-valuetext={dbSpoken(value)}
		aria-disabled={disabled || undefined}
		title={dbSpoken(value)}
		onkeydown={key}
		onblur={onchange}
		ondblclick={() => {
			if (disabled) return;
			oninput(0);
			onchange();
		}}
		{@attach drag}
	>
		<LevelMeter read={() => besideFader(read())} {running} lying />
		<div class="travel" bind:this={travel}>
			<span class="cap" style:left="{at * 100}%"></span>
		</div>
	</div>
	<output class={{ moved: value !== 0 }}>{dbShort(value)}</output>
</div>

<style>
	.level {
		display: flex;
		align-items: center;
		gap: 8px;
		min-width: 0;
	}
	.slider {
		position: relative;
		flex: 1;
		display: flex;
		align-items: center;
		height: 24px;
		border-radius: 6px;
		cursor: ew-resize;
		touch-action: none;
	}
	.slider.disabled {
		cursor: not-allowed;
		opacity: 0.5;
	}
	/* the cap's middle reaches both ends of the meter */
	.travel {
		position: absolute;
		inset: 0 4px;
	}
	.cap {
		position: absolute;
		top: 3px;
		bottom: 3px;
		width: 9px;
		margin-left: -4.5px;
		border: 1px solid #0b0b0d;
		border-radius: 3px;
		background:
			linear-gradient(var(--stem), var(--stem)) center / 2px 100% no-repeat,
			linear-gradient(90deg, #4c4c56, #35353d 40%, #2c2c33);
		box-shadow:
			inset 0 1px 0 rgba(255, 255, 255, 0.18),
			0 1px 4px rgba(0, 0, 0, 0.8);
	}
	.slider:hover:not(.disabled) .cap {
		background:
			linear-gradient(var(--stem), var(--stem)) center / 2px 100% no-repeat,
			linear-gradient(90deg, #5a5a65, #42424b 40%, #36363e);
	}
	output {
		flex: none;
		width: 34px;
		font-family: var(--mono);
		font-size: 0.68rem;
		text-align: right;
		color: var(--faint);
	}
	output.moved {
		color: var(--muted);
	}
</style>
