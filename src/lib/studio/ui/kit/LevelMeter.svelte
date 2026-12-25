<!--
	How loud it is now: a ladder of small lamps, the body (RMS) lit, the peaks above it dimmer, the
	highest peak of the last while held as a line. Reads `read` once a frame while `running`, then
	falls to rest and stops. For the eye alone: a level in figures belongs beside it.
-->
<script lang="ts">
	import { MeterFall, meterPosition, NO_LEVEL, type Level } from '../../audio/meters';
	import { kitTexts } from '../../i18n/kit';
	import { onFrame } from './frames';

	let {
		read,
		running,
		floor = -60,
		top = 0,
		lying = false,
		overs = false,
		over = $bindable(false),
		name = ''
	}: {
		/** The level since the last frame. */
		read: () => Level;
		running: boolean;
		/** dB at the bottom and at the top. */
		floor?: number;
		top?: number;
		/** From left to right instead of up. */
		lying?: boolean;
		/** Keep a lamp on once it was too loud, until it is pressed (the master, the microphone). */
		overs?: boolean;
		over?: boolean;
		/** What is measured, for the name of that lamp. */
		name?: string;
	} = $props();

	const { t } = kitTexts;
	const fall = new MeterFall();
	/** Of the canvas, as it is on the screen. */
	let size = { width: 0, height: 0, dpr: 1 };
	/** Seconds after the sound stopped until everything has fallen. */
	const REST = 4;

	let colours: { lit: string; peak: string; off: string; hold: string } | null = null;

	function draw(canvas: HTMLCanvasElement) {
		const ctx = canvas.getContext('2d');
		if (!ctx || !size.width || !size.height) return;
		const hex = (name: string) => getComputedStyle(canvas).getPropertyValue(name).trim();
		colours ??= {
			lit: hex('--signal'),
			peak: '#7a8f2c',
			off: '#1b1b20',
			hold: hex('--text')
		};
		const { width, height } = canvas;
		const long = lying ? width : height;
		const across = lying ? height : width;
		const lamp = Math.max(2, Math.round(3 * size.dpr));
		const gap = Math.max(1, Math.round(size.dpr));
		const count = Math.floor((long + gap) / (lamp + gap));
		const upTo = (gain: number) => Math.round(meterPosition(gain, floor, top) * count);
		const [body, peak, hold] = [upTo(fall.rms), upTo(fall.peak), upTo(fall.hold)];
		ctx.clearRect(0, 0, width, height);
		for (let i = 0; i < count; i++) {
			ctx.fillStyle =
				i === hold - 1
					? colours.hold
					: i < body
						? colours.lit
						: i < peak
							? colours.peak
							: colours.off;
			const at = i * (lamp + gap);
			if (lying) ctx.fillRect(at, 0, lamp, across);
			else ctx.fillRect(0, long - at - lamp, across, lamp);
		}
	}

	/** As sharp as the screen, whatever its size. */
	function measured(canvas: HTMLCanvasElement) {
		const measure = () => {
			const box = canvas.getBoundingClientRect();
			const dpr = devicePixelRatio || 1;
			size = { width: box.width, height: box.height, dpr };
			canvas.width = Math.round(box.width * dpr);
			canvas.height = Math.round(box.height * dpr);
			draw(canvas);
		};
		const seen = new ResizeObserver(measure);
		seen.observe(canvas);
		return () => seen.disconnect();
	}

	/** Follows the sound, and falls to rest after it. */
	function moving(canvas: HTMLCanvasElement) {
		void [floor, top, lying];
		const live = running;
		let quiet: number | null = null;
		const stop = onFrame((now) => {
			const level = live ? read() : NO_LEVEL;
			fall.update(level, now);
			if (overs && !over && level.peak > 1) over = true;
			draw(canvas);
			if (live) return;
			quiet ??= now;
			if (now - quiet > REST) stop();
		});
		return stop;
	}
</script>

<div class={['meter', { lying }]}>
	{#if overs}
		<button
			type="button"
			class={['over', { on: over }]}
			disabled={!over}
			aria-label={over ? t('level.clear', { name }) : undefined}
			aria-hidden={over ? undefined : true}
			title={over ? t('level.tooLoud') : undefined}
			onclick={() => {
				fall.clear();
				over = false;
			}}
		></button>
	{/if}
	<canvas aria-hidden="true" {@attach measured} {@attach moving}></canvas>
</div>

<style>
	.meter {
		display: flex;
		flex-direction: column;
		gap: 2px;
		width: 10px;
		height: 100%;
		padding: 2px;
		border-radius: 4px;
		background: var(--well);
		box-shadow: 0 0 0 1px var(--line);
	}
	.meter.lying {
		flex-direction: row-reverse;
		width: 100%;
		height: 10px;
	}
	canvas {
		display: block;
		flex: 1;
		min-width: 0;
		min-height: 0;
		width: 100%;
	}
	.lying canvas {
		width: auto;
		height: 100%;
	}
	/* a lamp of its own at the loud end; its target is larger than it looks */
	.over {
		position: relative;
		flex: none;
		width: 100%;
		height: 6px;
		padding: 0;
		border: 0;
		border-radius: 2px;
		background: #1b1b20;
		box-shadow: none;
		opacity: 1;
		cursor: default;
	}
	.lying .over {
		width: 6px;
		height: 100%;
	}
	.over::after {
		content: '';
		position: absolute;
		inset: -9px;
	}
	.over.on,
	.over.on:hover:not(:disabled) {
		background: var(--warn);
		cursor: pointer;
	}
</style>
