<!--
	Above the lanes: the sections, to select them, and the bars, to go to a place. Wide as the lanes, and
	it moves with them.
-->
<script lang="ts">
	import { stemsTexts } from '../../i18n/stems';
	import { beatsPerBar } from '../../model';
	import { studio } from '../../state/studio.svelte';
	import { dragged } from '../kit/dragged';
	import Icon from '../kit/Icon.svelte';
	import { firstThatFits, sectionForms } from '../kit/section-names';
	import { textWidth } from '../kit/text-width.svelte';
	import { followSections } from './actions';
	import { snapped } from './grid';
	import { stemsView } from './stems-view.svelte';
	import { beatAt, ticks } from './time-view';

	let { names }: { names: readonly string[] } = $props();

	const { t } = stemsTexts;

	const project = $derived(studio.project);
	const time = $derived(stemsView.time);
	const bar = $derived(beatsPerBar(project.meter));
	const beat = $derived(4 / project.meter.unit);
	const loop = $derived(studio.transport.loopRange);

	/** As the names are drawn, and px beside them. */
	const NAME_FONT = '600 12px Geist';
	const NAME_EDGES = 14;
	const forms = $derived(sectionForms(project.sections));
	const nameIn = (i: number, room: number) =>
		firstThatFits(forms[i], room - NAME_EDGES, (text) => textWidth(text, NAME_FONT));

	function select(id: string, extend: boolean) {
		const { view } = studio;
		// pressed again it lets go, but for a clip there: then the panel is about the whole song
		if (!extend && view.sectionIds.length === 1 && view.isSelected(id) && !view.clipId)
			view.selectRun(null);
		else view.selectSection(id, { extend });
		followSections();
	}

	// ------------------------------------------------------------------------------ the bars

	const HEIGHT = 24;
	let look: { font: string; ink: string } | null = null;

	function picture(canvas: HTMLCanvasElement) {
		const dpr = devicePixelRatio || 1;
		const [w, h] = [Math.round(time.width * dpr), HEIGHT * dpr];
		if (!w) return;
		if (canvas.width !== w || canvas.height !== h) [canvas.width, canvas.height] = [w, h];
		const ctx = canvas.getContext('2d');
		if (!ctx) return;
		// asked once: it makes the browser work out all styles at once, in the middle of a zoom
		look ??= {
			font: `500 10.5px ${getComputedStyle(canvas).getPropertyValue('--mono')}`,
			ink: getComputedStyle(canvas).getPropertyValue('--muted')
		};
		ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
		ctx.clearRect(0, 0, time.width, HEIGHT);
		ctx.font = look.font;
		ctx.textBaseline = 'middle';
		for (const tick of ticks(time, project.meter)) {
			const x = tick.beat * time.scale - stemsView.offset;
			const size = tick.named ? 9 : tick.bar === null ? 3 : 5;
			ctx.fillStyle = tick.named ? '#5a5a66' : '#3a3a43';
			ctx.fillRect(Math.round(x * dpr) / dpr, HEIGHT - size, 1 / dpr, size);
			if (!tick.named) continue;
			ctx.fillStyle = look.ink;
			ctx.fillText(String(tick.bar), x + 5, HEIGHT / 2 + 1);
		}
	}

	/** Where a press or a drag on the bars leads: a beat, or anywhere with Ctrl or ⌘. */
	function placeAt(e: PointerEvent) {
		const bars = (e.currentTarget as HTMLElement).getBoundingClientRect();
		const x = e.clientX - bars.left;
		const free = e.metaKey || e.ctrlKey;
		return Math.min(
			studio.transport.beats,
			snapped(beatAt(time, x), free ? 'free' : 'beat', project.meter)
		);
	}
	const drag = dragged(() => ({
		start(e) {
			if (!studio.transport.playing) studio.transport.seek(placeAt(e));
		},
		move(_dx, _dy, e) {
			// while it plays it jumps once, when the pointer lets go
			if (!studio.transport.playing) studio.transport.seek(placeAt(e));
		},
		end(_moved, e) {
			stemsView.stay();
			if (studio.transport.playing) studio.transport.seek(placeAt(e));
		}
	}));

	function key(e: KeyboardEvent) {
		if (e.metaKey || e.ctrlKey || e.altKey) return;
		const here = studio.transport.at;
		const step = e.shiftKey ? beat : bar;
		const to = {
			ArrowRight: (Math.floor(here / step + 1e-6) + 1) * step,
			ArrowLeft: (Math.ceil(here / step - 1e-6) - 1) * step,
			PageUp: here + 4 * bar,
			PageDown: here - 4 * bar,
			Home: 0,
			End: studio.transport.beats
		}[e.key];
		if (to === undefined) return;
		e.preventDefault();
		const place = Math.max(0, Math.min(studio.transport.beats, to));
		studio.transport.seek(place);
		stemsView.show(place, place);
	}

	const now = $derived(Math.round(studio.transport.at));
	const barNow = $derived(Math.floor(studio.transport.at / bar + 1e-6) + 1);
	const beatNow = $derived(
		Math.floor((studio.transport.at - (barNow - 1) * bar) / beat + 1e-6) + 1
	);
</script>

<div class="ruler">
	<div class="sections" role="group" aria-label={t('ruler.sections')}>
		<div class="moves" style:transform="translate3d({-stemsView.offset}px, 0, 0)">
			{#each project.sections as section, i (section.id)}
				{@const left = studio.starts[i] * time.scale}
				{@const width = (studio.starts[i + 1] - studio.starts[i]) * time.scale}
				{@const slid = Math.max(0, Math.min(stemsView.offset - left, width - 70))}
				<button
					type="button"
					class={{ chosen: studio.view.isSelected(section.id) }}
					aria-pressed={studio.view.isSelected(section.id)}
					aria-label={t('ruler.section', {
						name: names[i],
						from: studio.starts[i] / bar + 1,
						to: studio.starts[i + 1] / bar
					})}
					title={names[i]}
					style:left="{left}px"
					style:width="{width}px"
					onclick={(e) => select(section.id, e.shiftKey)}
					ondblclick={() => void studio.transport.playSection(section.id)}
					onfocus={(e) => {
						// come to with the keyboard: into sight, as nothing here scrolls by itself
						if (e.currentTarget.matches(':focus-visible'))
							stemsView.show(studio.starts[i], studio.starts[i + 1]);
					}}
				>
					<span style:transform="translateX({slid}px)">{nameIn(i, width - slid)}</span>
				</button>
			{/each}
		</div>
	</div>
	<div
		class="bars"
		role="slider"
		tabindex="0"
		aria-label={t('ruler.position')}
		aria-valuemin={0}
		aria-valuemax={Math.round(studio.transport.beats)}
		aria-valuenow={now}
		aria-valuetext={t('ruler.at', { bar: barNow, beat: beatNow })}
		onkeydown={key}
		{@attach drag}
	>
		{#if loop}
			<span
				class="loop"
				style:left="{loop.from * time.scale - stemsView.offset}px"
				style:width="{(loop.to - loop.from) * time.scale}px"
			>
				<Icon name="loop" size={11} />
			</span>
		{/if}
		<canvas aria-hidden="true" {@attach picture}></canvas>
	</div>
</div>

<style>
	.ruler {
		position: relative;
		min-width: 0;
		overflow: clip;
		background: var(--panel);
	}
	.sections {
		position: relative;
		height: 28px;
	}
	.moves {
		position: absolute;
		inset: 0;
		width: 0;
	}
	.sections button {
		position: absolute;
		top: 3px;
		height: 24px;
		padding: 0 7px;
		overflow: hidden;
		border: 0;
		border-radius: 0;
		background: none;
		/* a hairline where it begins */
		box-shadow: inset 1px 0 0 var(--line-2);
		color: var(--muted);
		font-size: 0.75rem;
		font-weight: 600;
		text-align: left;
		white-space: nowrap;
	}
	.sections button:hover:not(:disabled) {
		background: var(--panel-3);
		border-color: transparent;
		color: var(--text);
	}
	.sections button:active:not(:disabled) {
		transform: none;
	}
	.sections button.chosen,
	.sections button.chosen:hover:not(:disabled) {
		background: var(--panel-3);
		box-shadow: inset 0 -2px 0 var(--signal);
		color: var(--text);
	}
	.sections button:focus-visible {
		outline-offset: -2px;
	}
	.sections span {
		display: inline-block;
		vertical-align: bottom;
	}
	.bars {
		position: relative;
		height: 24px;
		border-top: 1px solid var(--line);
		cursor: pointer;
		touch-action: none;
	}
	.bars:focus-visible {
		outline-offset: -2px;
	}
	canvas {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
	}
	.loop {
		position: absolute;
		top: 0;
		bottom: 0;
		display: grid;
		justify-items: end;
		padding: 2px 3px 0 0;
		border-inline: 1.5px solid var(--signal);
		background: var(--signal-soft);
		color: var(--signal);
	}
</style>
