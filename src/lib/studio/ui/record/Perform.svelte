<!--
	From a take to an AI stem, all on one page: the notes that are heard in it, the piano roll to put
	them right, and who performs them. The recording itself is never changed.
-->
<script lang="ts">
	import { onMount, tick, untrack } from 'svelte';
	import type { Clip, Take, Track } from '../../model';
	import type { Hearing } from '../../state/headphones';
	import type { StudioError } from '../../state/errors';
	import { errorText } from '../../state/texts';
	import { studio } from '../../state/studio.svelte';
	import { waveOf } from '../../state/waves.svelte';
	import { commonTexts } from '../../i18n/common';
	import { recordTexts } from '../../i18n/record';
	import { instrumentId } from '../../audio/instruments';
	import Icon from '../kit/Icon.svelte';
	import IconButton from '../kit/IconButton.svelte';
	import ProgressBar from '../kit/ProgressBar.svelte';
	import Segmented from '../kit/Segmented.svelte';
	import { fractionOf } from '../../state/progress';
	import { desk } from './desk.svelte';
	import Performer from './Performer.svelte';
	import { sheetNotes, sheetOf, takeNotes } from './perform';
	import PianoRoll from '../shared/PianoRoll.svelte';
	import { runName } from '../shared/names';
	import { runUnder } from './takes';

	/** The one take there is: another one has another bench. */
	let { track, clip, take }: { track: Track; clip: Clip; take: Take } = $props();

	const { t } = recordTexts;
	const { t: c } = commonTexts;
	const { transport, queue, edits, headphones } = studio;
	const p = $derived(studio.project);

	const run = $derived(runUnder(p, clip));
	const place = $derived(run ? runName(p.sections, run) : t('takes.behind'));
	const number = $derived(clip.takes.indexOf(take) + 1);
	const sheet = $derived(sheetOf(p, clip));
	const notes = $derived(sheet ? sheetNotes(p, take, sheet) : []);
	const played = $derived(take.assetId === null);
	const wave = $derived.by(() => {
		const w = waveOf(p, clip, take);
		if (!w || !sheet) return null;
		// from the clip's edges to the bars around it
		const perBeat = (w.to - w.from) / clip.length;
		return {
			peaks: studio.waves.of(w.assetId),
			from: w.from - sheet.inside.from * perBeat,
			to: w.to + (sheet.beats - sheet.inside.to) * perBeat
		};
	});

	const listening = $derived(queue.jobFor({ takeId: take.id }));
	/** Why no notes were found: said here, so it leaves the list of jobs. */
	let failed = $state.raw<StudioError | null>(null);
	$effect(() => {
		const job = queue.failed.find((j) => 'takeId' in j.order && j.order.takeId === take.id);
		if (!job) return;
		failed = job.error;
		untrack(() => queue.dismiss(job.id));
	});
	/** They want to write the notes after all: the empty roll is theirs. */
	let byHand = $state(false);
	const stuck = $derived(!!failed && !notes.length && !listening && !byHand);
	let roll: HTMLElement | undefined = $state();
	async function write() {
		byHand = true;
		await tick();
		roll?.querySelector<HTMLElement>('[role="listbox"]')?.focus();
	}
	const heard = $derived(transport.isAuditioned(take.id));

	// the first step needs nobody to press for it
	onMount(() => {
		if (!played && !take.notes.length && !listening && !failed) queue.findNotes(take.id);
		headphones.about(take.id, played ? 'sound' : 'both');
		return () => headphones.about(null);
	});

	function change(next: Parameters<typeof takeNotes>[3]) {
		if (!sheet) return;
		edits.setNotes(take.id, takeNotes(p, take, sheet, next));
		edits.end();
	}

	function find() {
		failed = null;
		byHand = false;
		queue.findNotes(take.id);
	}

	async function listen(from?: number) {
		await transport.listen({ type: 'take', takeId: take.id, alone });
		if (from !== undefined && sheet && transport.isAuditioned(take.id))
			transport.seek(sheet.from + from);
	}
	let alone = $state(true);

	const instrument = $derived(
		take.origin.type === 'midi' ? instrumentId(take.origin.instrument) : 'lead'
	);

	const hearings = $derived([
		{ value: 'sound', label: t('roll.sound') },
		{ value: 'both', label: t('roll.both') },
		{ value: 'notes', label: t('roll.notes') }
	] as { value: Hearing; label: string }[]);
</script>

<section class="bench">
	<header>
		<IconButton icon="back" label={t('perform.back')} onclick={() => desk.leave()} />
		<h2>
			{run
				? t('perform.title', { take: c('take', { n: number }), place })
				: t('perform.titleAlone', { take: c('take', { n: number }) })}
		</h2>
	</header>

	<div class="panel two" data-stem={track.kind}>
		<div class="steps">
			<div class={['step one', { wait: !!listening }]}>
				<span class="n">1</span>
				<h3>{t('perform.find')}</h3>
				<div class="how" role="status">
					{#if listening}
						<div class="progress">
							<ProgressBar
								label={t('perform.listening')}
								value={listening.step ? fractionOf(listening.step) : null}
								text=""
							/>
						</div>
					{:else if failed && !notes.length}
						<!-- why, and what to do, stands where the notes would be -->
						<span class="bad">
							<Icon name="error" size={16} />
							{failed.code === 'no-notes' ? t('perform.nothing') : t('perform.failed')}
						</span>
					{:else if notes.length}
						<span>
							{played
								? t('perform.fromMidi', { count: notes.length })
								: t('perform.found', { count: notes.length })}
						</span>
					{:else}
						<span>{t('perform.none')}</span>
					{/if}
				</div>
				{#if listening}
					<button type="button" class="ghost small" onclick={() => queue.cancel(listening.id)}>
						{c('stop')}
					</button>
				{:else if !played && !stuck}
					<button
						type="button"
						class="ghost small"
						disabled={!studio.canEdit}
						title={notes.length ? t('perform.againNote') : undefined}
						onclick={find}
					>
						{notes.length ? t('perform.again') : t('perform.listen')}
					</button>
				{/if}
			</div>
			<div class="step grow">
				<span class="n">2</span>
				<h3>{t('perform.correct')}</h3>
				<span class="how">{t('perform.correctNote')}</span>
			</div>
		</div>
		{#if sheet}
			<div class="roll" bind:this={roll}>
				{#if stuck && failed}
					<div class="stuck" role="alert">
						<Icon name="error" size={22} />
						<p>{errorText(failed)}</p>
						<div>
							<button type="button" disabled={!studio.canEdit} onclick={find}>
								<Icon name="again" size={16} />{c('tryAgain')}
							</button>
							<button type="button" disabled={!studio.canEdit} onclick={write}>
								<Icon name="note" size={16} />{t('perform.byHand')}
							</button>
						</div>
					</div>
				{/if}
				<PianoRoll
					{notes}
					beats={sheet.beats}
					inside={sheet.inside}
					firstBar={sheet.firstBar}
					meter={p.meter}
					key={p.key}
					chords={sheet.chords}
					{wave}
					label={t('roll.label', { place })}
					disabled={!studio.canEdit || !!listening}
					running={heard && transport.playing}
					beat={() => transport.beat - sheet.from}
					onchange={change}
					onseek={(beat: number) => (heard ? transport.seek(sheet.from + beat) : void listen(beat))}
					onaudition={(pitch: number) => void transport.previewNote(pitch, instrument)}
				>
					{#snippet tools()}
						<IconButton
							icon={heard ? 'stop' : 'play'}
							face
							label={heard ? t('take.stop') : t('roll.play')}
							onclick={() => listen()}
						/>
						{#if !played}
							<Segmented
								label={t('roll.hear')}
								size="s"
								options={hearings}
								value={headphones.hearing}
								onchange={(h: Hearing) => headphones.about(take.id, h)}
							/>
						{/if}
						<IconButton
							icon="levels"
							label={t('roll.withBand')}
							pressed={!alone}
							onclick={() => {
								alone = !alone;
								if (heard) {
									const at = transport.at - sheet.from;
									transport.stop();
									void listen(at);
								}
							}}
						/>
					{/snippet}
				</PianoRoll>
			</div>
		{/if}
	</div>

	<div class="panel three">
		<div class="step">
			<span class="n">3</span>
			<h3>{t('perform.who')}</h3>
		</div>
		{#key take.id}
			<Performer {track} {clip} {take} {run} {place} notes={notes.length} ready={!listening} />
		{/key}
	</div>
</section>

<style>
	.bench {
		display: grid;
		grid-template:
			'head head' auto
			'two three' minmax(0, 1fr) / minmax(0, 1fr) 340px;
		gap: 10px 12px;
		height: 100%;
		min-height: 0;
	}
	header {
		grid-area: head;
		display: flex;
		align-items: center;
		gap: 10px;
		min-width: 0;
		min-height: 40px;
	}
	header h2 {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		line-height: 1.4;
	}
	.step {
		display: flex;
		align-items: center;
		gap: 10px;
		min-width: 0;
	}
	.n {
		flex: none;
		width: 22px;
		font-family: var(--lcd);
		font-size: 1.35rem;
		font-weight: 800;
		line-height: 1;
		color: var(--muted);
	}
	h3 {
		flex: none;
	}
	.how {
		min-width: 0;
		font-size: 0.8rem;
		color: var(--muted);
	}
	.steps {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0 26px;
		min-height: 46px;
		padding: 0 18px;
	}
	.steps .step {
		min-height: 40px;
	}
	.one {
		flex: none;
		max-width: 60%;
	}
	.grow {
		flex: 1;
	}
	.one button {
		flex: none;
	}
	.progress {
		width: 180px;
	}
	.bad {
		display: inline-flex;
		gap: 7px;
		line-height: 1.35;
		color: var(--text);
	}
	.bad > :global(svg) {
		color: var(--err);
	}
	.panel {
		display: flex;
		flex-direction: column;
		min-height: 0;
		padding: 0;
		overflow: hidden;
		border-radius: var(--desk-radius);
	}
	.panel > .step {
		min-height: 46px;
		padding: 0 18px;
	}
	.two {
		grid-area: two;
	}
	.two .how {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.three {
		grid-area: three;
	}
	.stuck {
		position: absolute;
		inset: 50% auto auto 50%;
		z-index: 3;
		display: grid;
		justify-items: center;
		gap: 12px;
		width: min(440px, 88%);
		padding: 22px 24px;
		border: 1px solid var(--line-2);
		border-radius: 12px;
		background: var(--panel-2);
		text-align: center;
		text-wrap: balance;
		transform: translate(-50%, -50%);
	}
	.stuck > :global(svg) {
		color: var(--err);
	}
	.stuck div {
		display: flex;
		flex-wrap: wrap;
		justify-content: center;
		gap: 8px;
	}
	.stuck button {
		display: inline-flex;
		align-items: center;
		gap: 8px;
		font-size: 0.86rem;
	}
	.roll {
		position: relative;
		flex: 1;
		min-height: 0;
		border-top: 1px solid var(--line);
	}
	@media (max-width: 1180px) {
		.bench {
			grid-template-columns: minmax(0, 1fr) 300px;
		}
		.grow .how {
			display: none;
		}
	}
</style>
