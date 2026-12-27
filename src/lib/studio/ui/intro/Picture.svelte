<!--
	The picture over the words of the introduction. The canvas has the one picture all steps share (figures.ts):
	it goes from step to step and then rests. Over it stand the words of each step's picture, which come once
	what they name is there. For the eye alone: what it shows, the text says.
-->
<script lang="ts">
	import { prefersReducedMotion } from 'svelte/motion';
	import { commonTexts } from '../../i18n/common';
	import { introTexts } from '../../i18n/intro';
	import Icon from '../kit/Icon.svelte';
	import { stemIcon } from '../kit/stems';
	import { sectionNames } from '../shared/names';
	import { draw, inksOf } from './draw';
	import {
		CHOICE,
		CHORUS,
		FINISHED,
		hasSigns,
		HEIGHT,
		KEY_WIDTH,
		keyX,
		MADE,
		OUT,
		partWidth,
		partX,
		posesIn,
		restOf,
		RUN,
		signAt,
		stepsIn,
		SUNG,
		sungX,
		TAKES_Y,
		WHOLE_Y,
		WIDTH,
		WORDS_Y
	} from './figures';
	import { Motion } from './motion';
	import { PARTS, STARTS, STEMS } from './outline';
	import { CHORDS } from './steps';

	let {
		step,
		by = 0,
		sounding = null
	}: {
		step: number;
		/** How many steps on from the last one it is: back, a picture is only put back, not told again. */
		by?: number;
		/** The chord that is heard now. */
		sounding?: number | null;
	} = $props();

	const { t } = introTexts;
	const c = commonTexts.t;
	const names = $derived(sectionNames(PARTS));

	/** Between two steps that don't follow each other the picture goes, and comes again, ms. */
	const AWAY = 120;
	const HERE = 240;
	const far = $derived(Math.abs(by) > 1);

	/** When the words of each picture come, ms. */
	const LATE = [1100, 250, RUN.at + 100, 100, 700, 450];
	const late = $derived(by < 0 ? (far ? AWAY : 220) : LATE[step] + (far ? AWAY : 0));

	/** The canvas, for as long as it is there. */
	function stage(canvas: HTMLCanvasElement) {
		const steps = stepsIn(posesIn(inksOf(canvas)));
		const motion = new Motion(steps[0].from);
		const ctx = canvas.getContext('2d');
		let frame = 0;

		const paint = () => ctx && draw(ctx, motion.now, canvas.width / WIDTH);
		function run(time: number) {
			const moving = motion.step(time);
			paint();
			frame = moving ? requestAnimationFrame(run) : 0;
		}
		/** As sharp as the screen. */
		function measure() {
			canvas.width = Math.round(WIDTH * (devicePixelRatio || 1));
			canvas.height = Math.round((canvas.width * HEIGHT) / WIDTH);
			paint();
		}
		measure();
		addEventListener('resize', measure);

		$effect(() => {
			const told = steps[step];
			const began = performance.now();
			cancelAnimationFrame(frame);
			canvas.style.opacity = '';
			if (prefersReducedMotion.current) {
				motion.stand(restOf(told));
				paint();
			} else if (!far) {
				motion.go(by < 0 ? told.back : [...told.arrive, ...told.moves], began);
				frame = requestAnimationFrame(run);
			} else {
				let gone = false;
				frame = requestAnimationFrame(function cut(time) {
					const since = time - began;
					if (since >= AWAY && !gone) {
						gone = true;
						motion.stand(by < 0 ? restOf(told) : told.from);
						if (by > 0) motion.go(told.moves, began + AWAY);
					}
					const share = gone ? Math.min(1, (since - AWAY) / HERE) : 1 - Math.max(0, since) / AWAY;
					canvas.style.opacity = share < 1 ? String(share) : '';
					const moving = motion.step(time);
					paint();
					frame = moving || share < 1 ? requestAnimationFrame(cut) : 0;
				});
			}
		});
		return () => {
			removeEventListener('resize', measure);
			cancelAnimationFrame(frame);
		};
	}
</script>

<div
	class={['picture', { told: by >= 0 }]}
	aria-hidden="true"
	style:--late="{late}ms"
	style:--choice="{CHOICE}ms"
>
	<canvas {@attach stage}></canvas>

	<div class={['words', { on: step === 0 }]}>
		{#each names as name, i (i)}
			<span class="at name" style:--i={i} style:left="{40 + STARTS[i] * 5}px" style:top="292px">
				{name}
			</span>
		{/each}
	</div>

	<div class={['words chords', { on: step === 1, silent: sounding === null }]}>
		<b class="at" style:left="40px" style:top="20px">{names[1]}</b>
		{#each CHORDS as chord, i (i)}
			<span
				class={['key', { sounds: sounding === i }]}
				lang="en"
				style:--i={i}
				style:left="{keyX(i)}px"
				style:width="{KEY_WIDTH}px"
			>
				{chord}
			</span>
		{/each}
		{#each SUNG as { at, text } (at)}
			<span
				class="at syllable"
				lang="en"
				style:--at={at}
				style:left="{sungX(at)}px"
				style:top="{WORDS_Y - 15}px"
			>
				{text}
			</span>
		{/each}
	</div>

	<!-- the song has its name while it is one -->
	<span
		class={['at passing', { on: step === 2 }]}
		style:left="40px"
		style:top="{WHOLE_Y - 11}px"
		style:--until="{RUN.at}ms"
	>
		{t('song')}
	</span>
	{#each STEMS as stem, i (stem)}
		{@const [x, y] = signAt(step, i)}
		<span
			class={[
				'sign',
				{
					on: hasSigns(step),
					named: step < 4,
					parts: step === 3,
					hushed: step === 3 && stem !== 'bass'
				}
			]}
			data-stem={stem}
			style:--i={i}
			style:--room="{MADE[0]}ms"
			style:translate="{x}px {y}px"
		>
			<Icon name={stemIcon(stem)} size={19} /><span>{c(`stem.${stem}`)}</span>
		</span>
	{/each}

	<div class={['words', { on: step === 3 }]}>
		{#each names as name, i (i)}
			<span
				class={['at small', { hushed: step === 3 && i !== CHORUS }]}
				style:left="{partX(i) + 2}px"
				style:top="8px"
				style:max-width="{partWidth(i)}px"
			>
				{name}
			</span>
		{/each}
		<span
			class="at made"
			style:left="69px"
			style:top="{TAKES_Y[0] - 11}px"
			style:--made="{MADE[0]}ms"
		>
			{t('takes')}
		</span>
		{#each TAKES_Y as y, i (i)}
			<span
				class={['take made', { first: i === 0, chosen: i === 1 }]}
				style:left="{partX(CHORUS) - 34}px"
				style:top="{y - 11}px"
				style:--made="{MADE[i]}ms"
			>
				{i + 1}
			</span>
		{/each}
	</div>

	<div class={['words', { on: step === 4 }]}>
		<span class="at who" data-stem="recording" style:left="40px" style:top="110px">
			<Icon name="microphone" size={19} />{t('you')}
		</span>
		<span
			class="at who made"
			data-stem="strings"
			style:left="40px"
			style:top="265px"
			style:--made="2550ms"
		>
			<Icon name={stemIcon('strings')} size={19} />{c('stem.strings')}
		</span>
	</div>

	<div class={['words', { on: step === 5 }]}>
		<span
			class="at out made"
			style:left="{OUT.x}px"
			style:top="14px"
			style:--made="{FINISHED + 500}ms"
		>
			<Icon name="download" size={17} />{t('song')}<span class="mono">WAV MP3</span>
		</span>
		<span
			class="at out made"
			style:left="{OUT.x}px"
			style:top="174px"
			style:--made="{FINISHED + 700}ms"
		>
			<Icon name="download" size={17} />{t('stems')}<span class="mono">WAV MIDI</span>
		</span>
	</div>
</div>

<style>
	.picture {
		position: relative;
		width: 960px;
		height: 344px;
		overflow: hidden;
		font-size: 0.82rem;
		line-height: 22px;
		color: var(--muted);
	}
	canvas {
		position: absolute;
		inset: 0;
		width: 960px;
		height: 344px;
	}
	.words {
		position: absolute;
		inset: 0;
		opacity: 0;
		transition: opacity 0.16s;
	}
	.words.on {
		opacity: 1;
		transition: opacity 0.5s var(--late);
		@starting-style {
			opacity: 0;
		}
	}
	/* what is there only once the picture has come to it: hidden with its words, and late among them */
	.told .on .made {
		animation: appear 0.4s var(--made) backwards;
	}
	.told .on .name {
		animation: appear 0.4s calc(var(--late) + var(--i) * 60ms) backwards;
	}
	@keyframes appear {
		from {
			opacity: 0;
		}
	}
	.at {
		position: absolute;
		white-space: nowrap;
	}
	b {
		font-family: var(--display);
		font-size: 0.86rem;
		font-weight: 600;
		color: var(--text);
	}

	/* the keys of the sheet, larger: they come one after the other and are played once */
	.key {
		position: absolute;
		top: 60px;
		display: grid;
		place-items: center;
		height: 66px;
		border: 1px solid var(--line-2);
		border-radius: 10px;
		background: linear-gradient(180deg, #23232a, #1b1b21);
		box-shadow:
			inset 0 1px 0 rgba(255, 255, 255, 0.06),
			0 1px 2px rgba(0, 0, 0, 0.5);
		font-size: 1.3rem;
		font-weight: 620;
		color: var(--text);
		opacity: 0;
		translate: 0 10px;
	}
	.on .key {
		opacity: 1;
		translate: none;
		transition:
			opacity 0.4s calc(var(--late) + var(--i) * 90ms),
			translate 0.6s var(--ease-out) calc(var(--late) + var(--i) * 90ms);
	}
	/* lit without a sound they are white: lime is what is heard */
	.told .on.silent .key {
		animation: passed 0.55s calc(1100ms + var(--i) * 460ms);
	}
	@keyframes passed {
		0%,
		70% {
			border-color: rgba(255, 255, 255, 0.42);
		}
	}
	.key.sounds {
		border-color: var(--signal-line);
		background: linear-gradient(var(--signal-soft), var(--signal-soft)), var(--panel-2);
		color: var(--signal);
	}
	.syllable {
		font-size: 1.24rem;
		line-height: 30px;
		letter-spacing: -0.01em;
		color: var(--text);
	}
	/* each with its note (stepsIn in figures.ts) */
	.told .on .syllable {
		animation: appear 0.35s calc(720ms + var(--at) * 32ms) backwards;
	}
	.passing {
		font-weight: 560;
		color: var(--text);
		opacity: 0;
	}
	.told .passing.on {
		animation: pass var(--until) 0.25s;
	}
	@keyframes pass {
		0% {
			opacity: 0;
		}
		30%,
		80% {
			opacity: 1;
		}
		100% {
			opacity: 0;
		}
	}

	/* a stem's sign goes along: from its lane to its fader */
	.sign {
		position: absolute;
		left: -10px;
		top: -11px;
		display: flex;
		align-items: center;
		gap: 10px;
		height: 22px;
		font-weight: 560;
		white-space: nowrap;
		color: var(--text);
		opacity: 0;
		transition:
			opacity 0.16s,
			translate 0s 0.16s;
	}
	.sign.on {
		opacity: 1;
		transition:
			opacity 0.45s calc(var(--late) + var(--i) * 40ms),
			translate 0.7s var(--ease-out);
	}
	/* once the lanes make room (stepsIn in figures.ts) */
	.told .sign.parts {
		transition-delay: 0s, var(--room);
	}
	.sign > :global(svg),
	.who > :global(svg) {
		color: var(--stem);
	}
	.sign > span {
		opacity: 0;
		transition: opacity 0.16s;
	}
	.sign.named > span {
		opacity: 1;
	}
	/* what isn't worked on steps back meanwhile, as its lanes do */
	.told .hushed {
		animation: hush calc(var(--choice) + 1400ms);
	}
	@keyframes hush {
		13%,
		85% {
			opacity: 0.35;
		}
	}
	.small {
		overflow: hidden;
		font-size: 0.74rem;
		text-overflow: ellipsis;
	}
	.take {
		position: absolute;
		width: 24px;
		text-align: right;
		font-family: var(--mono);
		font-size: 0.74rem;
	}
	.take.chosen {
		color: var(--signal);
	}
	.told .on .take.first {
		animation:
			appear 0.4s var(--made) backwards,
			was-chosen var(--choice);
	}
	.told .on .take.chosen {
		animation:
			appear 0.4s var(--made) backwards,
			not-yet var(--choice);
	}
	@keyframes was-chosen {
		0%,
		99% {
			color: var(--signal);
		}
	}
	@keyframes not-yet {
		0%,
		99% {
			color: var(--muted);
		}
	}

	.who {
		display: flex;
		align-items: center;
		gap: 10px;
		font-weight: 560;
		color: var(--text);
	}
	.out {
		display: flex;
		align-items: center;
		gap: 9px;
		font-weight: 560;
		color: var(--text);
	}
	.mono {
		margin-left: 4px;
		font-family: var(--mono);
		font-size: 0.72rem;
		font-weight: 450;
		color: var(--faint);
	}
	/* app.css makes everything instant; nothing waits its turn either */
	@media (prefers-reduced-motion: reduce) {
		.picture * {
			transition-delay: 0s !important;
			animation: none !important;
		}
	}
</style>
