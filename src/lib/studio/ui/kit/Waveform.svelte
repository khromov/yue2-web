<!--
	The outline of a sound in the colour around it (`color`, usually var(--stem)), frames [from, to) over
	the width it is given, as sharp as the screen. For a clip longer than the window, draw only what
	shows (visiblePart in wave.ts): a canvas has a largest size. Closer than the peaks go it wants the
	samples themselves: `onzoom` asks for them, `samples` brings them.
-->
<script lang="ts">
	import type { Peaks } from '../../audio/peaks';
	import { columnBoxes, waveColumns, wantsSamples, type Samples } from './wave';

	let {
		peaks,
		from = 0,
		to,
		gain = 1,
		samples = null,
		played,
		onzoom
	}: {
		/** null: not read yet; a line stands in for it. */
		peaks: Peaks | null;
		/** Frames of the sound; past its end it is empty. */
		from?: number;
		/** The sound's end when left out. */
		to?: number;
		/** Linear, for a clip's own level (waveGain in wave.ts for dB). */
		gain?: number;
		samples?: Samples | null;
		/** 0..1 of the width: the part that has played is lit. */
		played?: number;
		/** Called when the view is closer than the peaks and `samples` don't cover it. */
		onzoom?: (from: number, to: number) => void;
	} = $props();

	/** Beyond this browsers refuse a canvas. */
	const WIDEST = 16384;

	let size = $state.raw({ width: 0, height: 0 });

	/** As sharp as the screen, whatever its size. */
	function measured(canvas: HTMLCanvasElement) {
		const measure = () => {
			const box = canvas.getBoundingClientRect();
			const dpr = devicePixelRatio || 1;
			const next = {
				width: Math.min(WIDEST, Math.round(box.width * dpr)),
				height: Math.round(box.height * dpr)
			};
			if (next.width !== size.width || next.height !== size.height) size = next;
		};
		const seen = new ResizeObserver(measure);
		seen.observe(canvas);
		// zoomed in the browser: the same box, more pixels
		addEventListener('resize', measure);
		return () => {
			seen.disconnect();
			removeEventListener('resize', measure);
		};
	}

	const end = $derived(to ?? peaks?.frames ?? 0);
	const columns = $derived(
		peaks && size.width ? waveColumns(peaks, from, end, size.width, samples) : null
	);

	function drawn(canvas: HTMLCanvasElement) {
		const { width, height } = size;
		if (!width || !height) return;
		const ctx = canvas.getContext('2d');
		if (!ctx) return;
		canvas.width = width;
		canvas.height = height;
		const style = getComputedStyle(canvas);
		ctx.fillStyle = style.color;
		if (!columns) {
			ctx.globalAlpha = 0.4;
			ctx.fillRect(0, Math.floor(height / 2), width, 1);
			return;
		}
		const boxes = columnBoxes(columns, height, gain);
		const lit = played === undefined ? 0 : Math.round(played * width);
		const draw = (a: number, b: number) => {
			ctx.beginPath();
			for (let x = a; x < b; x++) ctx.rect(x, boxes[2 * x], 1, boxes[2 * x + 1]);
			ctx.fill();
		};
		draw(lit, width);
		if (lit) {
			ctx.fillStyle = style.getPropertyValue('--signal');
			draw(0, lit);
		}
	}

	/** The frames whose samples are needed and not there. */
	const missing = $derived.by(() => {
		if (!peaks || !wantsSamples(from, end, size.width)) return null;
		const n = samples?.channels[0]?.length ?? 0;
		if (samples && samples.from <= from && samples.from + n >= Math.min(end, peaks.frames))
			return null;
		return { from: Math.max(0, Math.floor(from)), to: Math.min(peaks.frames, Math.ceil(end)) };
	});

	$effect(() => {
		if (onzoom && missing) onzoom(missing.from, missing.to);
	});
</script>

<canvas aria-hidden="true" {@attach measured} {@attach drawn}></canvas>

<style>
	canvas {
		display: block;
		width: 100%;
		height: 100%;
	}
</style>
