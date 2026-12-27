<!--
	The introduction: over the studio at a first visit, and whenever somebody asks for it again. Six steps to be
	turned with its keys, the arrows or a finger; Escape, Skip and a press beside it close it at any of them.
	It has the floor meanwhile: no key gets through to the studio. shell/Introduce.svelte loads and shows it.
-->
<script lang="ts">
	import { flushSync } from 'svelte';
	import { createSubscriber } from 'svelte/reactivity';
	import { translate, locale } from '../../../i18n/i18n.svelte';
	import { formatBytes } from '../../../ui/format';
	import { commonTexts } from '../../i18n/common';
	import { introTexts } from '../../i18n/intro';
	import { studio } from '../../state/studio.svelte';
	import Icon from '../kit/Icon.svelte';
	import { isRecording, playOrStop } from '../shell/frame.svelte';
	import Picture from './Picture.svelte';
	import { CHORDS, firstDownload, stepBy, STEPS, staysHere, swiped, type StepId } from './steps';

	let {
		starter,
		onclose
	}: {
		/** The song a first visit finds is open: the last step ends with playing it. */
		starter: boolean;
		/** It is closed, and off the screen. */
		onclose: () => void;
	} = $props();

	const { t } = introTexts;
	const { setup, transport } = studio;
	const id = $props.id();
	/** What the chords are called while they are heard (transport.previewing). */
	const HEARD = 'introduction';

	let step = $state(0);
	/** How many steps on from the last one: Picture tells how it came. */
	let by = $state(0);
	/** On the way out to what plays, not just gone. */
	let playing = $state(false);
	let said = $state('');
	let dialog: HTMLDialogElement;

	const last = $derived(step === STEPS.length - 1);
	const hearing = $derived(transport.previewing === HEARD);

	const here = $derived(staysHere(setup));
	/** No song can be made in this browser: then nothing here may send anybody to try. */
	const cannot = $derived(setup.refusal === 'no-webgpu');
	const make = $derived(commonTexts.t('make.song'));
	const size = $derived.by(() => {
		const bytes = firstDownload(setup);
		if (!bytes) return null;
		// "about 5 GB", where formatBytes says 5.00
		return bytes < 1e9 ? formatBytes(bytes) : `${bytes / 1e9} ${translate(locale(), 'unit.GB')}`;
	});

	const textOf = (which: StepId) =>
		which === 'band' ? t('band.text', { make }) : t(`${which}.text`);
	function noteOf(which: StepId): string {
		switch (which) {
			case 'idea':
				return t(cannot ? 'idea.cannot' : here ? 'idea.private' : 'idea.sent');
			case 'band':
				if (cannot) return '';
				return size ? t('band.download', { size }) : t('band.time');
			case 'again':
				return t('again.note');
			case 'hum':
				return t('hum.note');
			case 'take':
				if (!starter) return '';
				return cannot ? t('take.look') : t('take.starter', { make });
			default:
				return '';
		}
	}
	const titleOf = (i: number) =>
		t('step', { step: i + 1, count: STEPS.length, title: t(`${STEPS[i]}.title`) });

	function go(to: number) {
		if (to === step) return;
		quiet();
		by = to - step;
		step = to;
		said = `${titleOf(to)}. ${textOf(STEPS[to])} ${noteOf(STEPS[to])}`;
	}

	// -------------------------------------------------------------------------------- the chords

	function hear() {
		void transport.previewChords(
			CHORDS.map((chord) => ({ chord, beats: 4 })),
			HEARD
		);
	}
	function quiet() {
		if (transport.previewing === HEARD) transport.stopPreview();
	}
	/** Whoever reads this is asked again in every frame: the preview's clock doesn't say when it moves. */
	const frames = createSubscriber((update) => {
		let frame = requestAnimationFrame(function look() {
			update();
			frame = requestAnimationFrame(look);
		});
		return () => cancelAnimationFrame(frame);
	});
	/** Which of the chords is heard now. */
	const sounding = $derived.by(() => {
		if (!hearing) return null;
		frames();
		const beat = transport.previewBeat;
		return beat === null ? null : Math.max(0, Math.min(CHORDS.length - 1, Math.floor(beat / 4)));
	});

	// -------------------------------------------------------------------------------- opening and closing

	function shown(element: HTMLDialogElement) {
		element.showModal();
		// on the whole of it, so that it is read from the start and no key is lit before anybody pressed one
		element.focus();
		return quiet;
	}

	/** The studio is there again at once; this only fades. */
	async function closed() {
		quiet();
		await Promise.allSettled(dialog.getAnimations().map((a) => a.finished));
		onclose();
	}

	function onward() {
		if (!last) return go(stepBy(step, 1));
		// up to where the song now plays; the class has to be there before it closes
		if (starter) flushSync(() => (playing = true));
		dialog.close();
		if (starter && !transport.playing) playOrStop();
	}

	// -------------------------------------------------------------------------------- keys and fingers

	/** Before anything of the studio hears of it; the browser does with a key what it always does. */
	function keydown(e: KeyboardEvent) {
		if (!dialog.open) return;
		e.stopPropagation();
		if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
		if (e.key === 'ArrowRight') go(stepBy(step, 1));
		else if (e.key === 'ArrowLeft') go(stepBy(step, -1));
		else if (e.target === dialog && (e.key === 'Enter' || e.key === ' ')) {
			if (!e.repeat) onward();
		} else return;
		e.preventDefault();
	}
	function keyup(e: KeyboardEvent) {
		if (dialog.open) e.stopPropagation();
	}

	/** Where a finger or the pointer went down. */
	let down: { x: number; y: number; outside: boolean } | null = null;
	function pointerdown(e: PointerEvent) {
		down = { x: e.clientX, y: e.clientY, outside: e.target === dialog };
	}
	function pointerup(e: PointerEvent) {
		if (!down) return;
		if (e.pointerType !== 'mouse') {
			const by = swiped(e.clientX - down.x, e.clientY - down.y);
			if (by) go(stepBy(step, by));
			else if (down.outside && e.target === dialog) dialog.close();
		} else if (down.outside && e.target === dialog) dialog.close();
		down = null;
	}
</script>

<svelte:window onkeydowncapture={keydown} onkeyupcapture={keyup} />

<dialog
	bind:this={dialog}
	class={{ playing }}
	tabindex="-1"
	aria-label={t('title')}
	aria-describedby="{id}-{step}"
	onclose={closed}
	onpointerdown={pointerdown}
	onpointerup={pointerup}
	onpointercancel={() => (down = null)}
	{@attach shown}
>
	<div class="sheet">
		<Picture {step} {by} {sounding} />

		<!-- all of them in one place, so that it is as high as the longest in any language -->
		<div class="texts">
			{#each STEPS as which, i (which)}
				<section id="{id}-{i}" class={{ on: i === step, before: i < step }} inert={i !== step}>
					<h2>{t(`${which}.title`)}</h2>
					<div>
						<p>{textOf(which)}</p>
						{#if which === 'chords'}
							{#if !isRecording()}
								<button type="button" class="hear" onclick={hear}>
									<!-- both in one place: it is as wide as the longer of them, whichever shows -->
									<span class={{ away: hearing }}><Icon name="play" size={15} />{t('hear')}</span>
									<span class={{ away: !hearing }}><Icon name="stop" size={15} />{t('stop')}</span>
								</button>
							{/if}
						{:else if noteOf(which)}
							<!-- at the end it says what to do now: no small print there -->
							<p class={{ note: which !== 'take' }}>{noteOf(which)}</p>
						{/if}
					</div>
				</section>
			{/each}
		</div>

		<footer>
			<div class="skip">
				<!-- with nothing to play, the key at the end is the way out itself -->
				{#if !last || starter}
					<button type="button" class="ghost" onclick={() => dialog.close()}>
						{t(last ? 'done' : 'skip')}
					</button>
				{/if}
			</div>
			<ol aria-label={t('steps')}>
				{#each STEPS as which, i (which)}
					<li>
						<button
							type="button"
							class="dot"
							aria-label={titleOf(i)}
							aria-current={i === step ? 'step' : undefined}
							onclick={() => go(i)}
						></button>
					</li>
				{/each}
			</ol>
			<div class="turn">
				<button
					type="button"
					class="ghost"
					disabled={step === 0}
					onclick={() => go(stepBy(step, -1))}
				>
					{t('back')}
				</button>
				<button type="button" class="primary" onclick={onward}>
					<!-- as wide as what it says at the end, so that Back beside it stays where it is -->
					<span class={{ away: last }}>{t('next')}</span>
					<span class={{ away: !last }}>
						{#if starter}<Icon name="play" size={17} />{/if}{t(starter ? 'play' : 'done')}
					</span>
				</button>
			</div>
		</footer>
	</div>
	<!-- at the top: below the rest it would make it a pixel longer -->
	<div class="sr-only" style="top: 0" role="status">{said}</div>
</dialog>

<style>
	dialog {
		width: 962px;
		max-width: calc(100vw - 32px);
		max-height: calc(100dvh - 24px);
		padding: 0;
		overflow: hidden auto;
		overscroll-behavior: contain;
		border: 1px solid var(--line-2);
		border-radius: 20px;
		background: var(--panel);
		color: var(--text);
		box-shadow:
			inset 0 1px 0 rgba(255, 255, 255, 0.06),
			var(--shadow-float);
		outline: none;
		touch-action: pan-y;
		opacity: 0;
		transition:
			opacity 0.18s,
			transform 0.18s,
			overlay 0.18s allow-discrete,
			display 0.18s allow-discrete;
	}
	dialog.playing {
		transform: translateY(-16px);
		transition-duration: 0.24s;
		transition-timing-function: ease-in;
	}
	dialog[open] {
		opacity: 1;
		transform: none;
		animation: rise 0.6s var(--ease-out);
	}
	@keyframes rise {
		from {
			opacity: 0;
			transform: translateY(18px);
		}
	}
	/* the studio waits without its colours, so that the one lime key is the one to press; they come back as
	   this goes */
	dialog::backdrop {
		background: rgba(4, 4, 6, 0);
		backdrop-filter: grayscale(0);
		transition:
			background-color 0.18s,
			backdrop-filter 0.18s,
			overlay 0.18s allow-discrete,
			display 0.18s allow-discrete;
	}
	dialog.playing::backdrop {
		transition-duration: 0.24s;
	}
	dialog[open]::backdrop {
		background: rgba(4, 4, 6, 0.74);
		backdrop-filter: grayscale(1);
		animation: dim 0.5s;
	}
	@keyframes dim {
		from {
			background: rgba(4, 4, 6, 0);
			backdrop-filter: grayscale(0);
		}
	}
	.sheet > :global(.picture) {
		border-bottom: 1px solid var(--line);
		background: var(--bg-2);
	}

	.texts {
		display: grid;
		padding: 30px 40px 0;
	}
	section {
		grid-area: 1 / 1;
		display: grid;
		grid-template-columns: 350px minmax(0, 1fr);
		gap: 30px;
		visibility: hidden;
		opacity: 0;
		translate: 14px 0;
		transition:
			opacity 0.14s,
			visibility 0s 0.14s,
			translate 0s 0.14s;
	}
	section.before {
		translate: -14px 0;
	}
	section.on {
		visibility: visible;
		opacity: 1;
		translate: none;
		transition:
			opacity 0.35s 0.1s,
			translate 0.55s var(--ease-out) 0.1s;
	}
	h2 {
		font-size: 1.9rem;
		font-weight: 700;
		line-height: 1.1;
		letter-spacing: -0.03em;
		text-wrap: balance;
	}
	section > div {
		display: grid;
		align-content: start;
		justify-items: start;
		gap: 12px;
		font-size: 1rem;
		line-height: 1.55;
		text-wrap: pretty;
	}
	.note {
		font-size: 0.86rem;
		line-height: 1.5;
		color: var(--muted);
	}
	/* one place for two labels */
	.hear,
	.primary {
		display: grid;
	}
	.hear > span,
	.primary > span {
		grid-area: 1 / 1;
		display: flex;
		align-items: center;
		justify-content: center;
		gap: 8px;
	}
	.away {
		visibility: hidden;
	}

	footer {
		position: sticky;
		bottom: 0;
		display: grid;
		grid-template-columns: 1fr auto 1fr;
		align-items: center;
		gap: 20px;
		padding: 22px 40px 26px;
		background: var(--panel);
	}
	.skip {
		justify-self: start;
		margin-left: -12px;
	}
	footer .ghost {
		min-height: 40px;
		padding: 0 12px;
	}
	ol {
		display: flex;
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.dot {
		display: grid;
		place-items: center;
		width: 28px;
		height: 32px;
		padding: 0;
		border: 0;
		background: none;
		box-shadow: none;
	}
	.dot:hover:not(:disabled) {
		background: none;
	}
	.dot::before {
		content: '';
		width: 8px;
		height: 8px;
		border-radius: 4px;
		background: var(--stem-other);
		transition:
			width 0.35s var(--ease-out),
			background-color 0.2s;
	}
	.dot:hover::before {
		background: var(--text);
	}
	.dot[aria-current]::before {
		width: 22px;
		background: var(--signal);
	}
	.turn {
		display: flex;
		justify-self: end;
		gap: 8px;
	}
	.turn .ghost:disabled {
		visibility: hidden;
	}
	.primary {
		align-items: center;
		min-width: 172px;
		height: 44px;
		font-family: var(--display);
		font-size: 0.86rem;
	}
	/* a small laptop, with the browser's own bars */
	@media (max-height: 624px) {
		.texts {
			padding-top: 20px;
		}
		footer {
			padding-block: 14px 18px;
		}
	}
	@media (prefers-reduced-motion: reduce) {
		dialog *,
		dialog::backdrop {
			transition-delay: 0s !important;
		}
		section {
			translate: none !important;
		}
	}
</style>
