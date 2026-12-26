<!--
	A sound file that was brought in, and how it is to go with the song: what it is, its tempo and key
	as heard, and what to do about them. It is in the song already; hearing it with a choice puts that
	in place, and another choice takes its place.
-->
<script lang="ts">
	import { onMount, untrack } from 'svelte';
	import { STEM_KINDS, type Project, type StemKind } from '../../model';
	import { studio } from '../../state/studio.svelte';
	import { findTake } from '../../state/edits';
	import { commonTexts } from '../../i18n/common';
	import { filesTexts } from '../../i18n/files';
	import { fixed } from '../../../i18n/i18n.svelte';
	import Dialog from '../kit/Dialog.svelte';
	import Icon from '../kit/Icon.svelte';
	import ProgressBar from '../kit/ProgressBar.svelte';
	import Stepper from '../kit/Stepper.svelte';
	import Waveform from '../kit/Waveform.svelte';
	import { arrivals, type SoundArrival } from './bring.svelte';
	import {
		LIKELY,
		sameNotes,
		SURE,
		tempoChoices,
		wholeTempo,
		withSound,
		type SoundChoice,
		type TimeChoice
	} from './files';
	import { runUnder } from '../record/takes';

	/** The one there is: another file has another dialog. */
	let { brought, onclose }: { brought: SoundArrival; onclose: () => void } = $props();

	const { t } = filesTexts;
	const { t: c } = commonTexts;
	const { queue, transport } = studio;

	const found = $derived(findTake(studio.project, brought.takeId));
	const assetId = $derived(found?.take.assetId ?? null);
	const measured = $derived(assetId ? (queue.measured[assetId] ?? null) : null);
	/** Why it could not be measured: said here, so it leaves the list of jobs. */
	let failed = $state(false);
	$effect(() => {
		const job = queue.failed.find((j) => 'takeId' in j.order && j.order.takeId === brought.takeId);
		if (!job) return;
		failed = true;
		untrack(() => queue.dismiss(job.id));
	});
	/** From before it is asked for until there is an answer, or somebody stopped it. */
	let asked = $state(false);
	const listening = $derived(
		!measured && !failed && (!asked || queue.jobFor({ takeId: brought.takeId }) !== null)
	);

	let open = $state(true);
	/** The song before this dialog changed it, and as it left it: only then is it its own to undo. */
	const base = untrack(() => studio.project);
	let mine: Project | null = null;
	let kind = $state<StemKind>(untrack(() => found?.track.kind ?? 'other'));
	/** One that was left as it is before stays so until somebody says otherwise. */
	let time = $state<TimeChoice>(
		untrack(() => (brought.fresh || found?.take.fit ? 'stretch' : 'as-is'))
	);
	/** Set by hand; null: as measured. */
	let tempo = $state<number | null>(null);
	let moveKey = $state(false);
	let cut = $state(true);
	let applying = $state(false);
	/** Other files that came with it. */
	const others = $derived(arrivals.count.of - arrivals.count.n);
	let same = $state(false);
	const heard = $derived(transport.isAuditioned(brought.takeId));

	onMount(() => {
		if (listening) queue.measure(brought.takeId);
		asked = true;
	});

	const songTempo = base.tempo;
	const choices = $derived(measured ? tempoChoices(measured, songTempo) : []);
	const its = $derived(tempo ?? (choices[0] ? wholeTempo(choices[0].tempo) : songTempo));
	/** To the tenth, as measured, where nobody typed another. */
	const exact = $derived(tempo ?? choices[0]?.tempo ?? songTempo);
	const faster = $derived(songTempo / exact - 1);
	const sure = $derived(measured ? measured.confidence : 0);
	const keys = $derived(measured?.keys.slice(0, 2) ?? []);
	const itsKey = $derived(keys[0]?.key ?? null);
	const clashes = $derived(itsKey !== null && !sameNotes(itsKey, base.key));
	const run = $derived(found ? runUnder(studio.project, found.clip) : null);
	const several = $derived(!!run && run.last > run.first);

	const percent = $derived(fixed(Math.abs(faster) * 100, Math.abs(faster) < 0.095 ? 1 : 0));

	/** Puts the choice in place of the last one. Whether it is cut is for the end: all of it is heard. */
	async function apply(end: boolean) {
		if (!studio.canEdit) return;
		if (mine && studio.project === mine) studio.undo();
		const choice: SoundChoice = {
			kind,
			time: measured || tempo !== null ? time : 'as-is',
			tempo: exact,
			firstBeat: measured?.firstBeat ?? 0,
			key: moveKey && clashes ? itsKey : null,
			cut: end && cut
		};
		studio.edit('take.fit', (p) => withSound(p, brought, choice));
		mine = studio.project;
		if (end && same) arrivals.forAll(choice, brought);
		const take = findTake(mine, brought.takeId)?.take;
		if (!take?.assetId || !take.fit) return;
		// stretched before it is played: that takes a while for a long file
		applying = true;
		await Promise.resolve(studio.source.read(take.assetId, 0, 1, take.fit.rate)).catch(() => {});
		applying = false;
	}

	async function hear() {
		if (heard) return void transport.stop();
		await apply(false);
		if (open) await transport.listen({ type: 'take', takeId: brought.takeId, alone: false });
	}

	/** Closed, by whichever way: what was only tried stays, as it is in the song already. */
	function over() {
		if (heard) transport.stop();
		// it may still be on its way to be heard
		else transport.stopPreview();
		onclose();
	}

	function done() {
		void apply(true);
		open = false;
	}

	function takeOut() {
		open = false;
		if (mine && studio.project === mine) studio.undo();
		if (brought.fresh) studio.edits.removeTrack(brought.trackId);
		else studio.edits.removeTake(brought.takeId);
	}

	const times: { value: TimeChoice; label: string; note: string }[] = $derived([
		{
			value: 'stretch',
			label: t('fit.stretch', { tempo: songTempo }),
			note:
				Math.abs(faster) < 0.002
					? t('fit.sameTempo')
					: faster > 0
						? t('fit.faster', { percent })
						: t('fit.slower', { percent })
		},
		{
			value: 'song',
			label: t('fit.song', { tempo: wholeTempo(exact) }),
			note: base.songs.length ? t('fit.songStretches') : t('fit.songNote')
		},
		{ value: 'as-is', label: t('fit.asIs'), note: t('fit.asIsNote') }
	]);
</script>

<Dialog title={t('fit.title')} bind:open size="m" onclose={over}>
	{#if found}
		<div class="file" data-stem={kind}>
			<p class="which">
				<span class="name">{brought.name}</span>
				{#if arrivals.count.of > 1}<span class="of">{t('fit.of', arrivals.count)}</span>{/if}
			</p>
			<div class="wave"><Waveform peaks={studio.waves.of(assetId)} /></div>
		</div>

		{#if brought.fresh}
			<div class="line">
				<label for="fit-kind">{t('fit.kind')}</label>
				<select id="fit-kind" bind:value={kind}>
					{#each STEM_KINDS as s (s)}<option value={s}>{c(`stem.${s}`)}</option>{/each}
				</select>
			</div>
		{/if}

		{#if listening}
			<div class="busy"><ProgressBar label={t('fit.listening')} value={null} text="" /></div>
		{:else}
			<fieldset>
				<legend>{t('fit.tempo')}</legend>
				<div class="tempo">
					<Stepper
						label={t('fit.itsTempo')}
						min={40}
						max={220}
						unit="BPM"
						bind:value={() => its, (v) => (tempo = v)}
					/>
					{#each choices.filter((x) => x.whole !== null && x.whole !== its) as x (x.tempo)}
						<button type="button" class="chip" onclick={() => (tempo = x.whole)}>
							{t('fit.or', { tempo: x.whole! })}
						</button>
					{/each}
					<span class={['how', { unsure: sure < SURE }]}>
						{failed
							? t('fit.notHeard')
							: tempo !== null
								? t('fit.byHand')
								: sure >= SURE
									? t('fit.sure')
									: sure >= LIKELY
										? t('fit.likely')
										: t('fit.guess')}
					</span>
				</div>
				{#each times as o (o.value)}
					<label class={['choice', { on: time === o.value }]}>
						<input type="radio" name="fit-time" value={o.value} bind:group={time} />
						<span><b>{o.label}</b><small>{o.note}</small></span>
					</label>
				{/each}
			</fieldset>

			{#if itsKey}
				<div class="key">
					<h3>{t('fit.key')}</h3>
					<p>
						{keys.length > 1
							? t('fit.soundsLikeOr', { key: itsKey, other: keys[1].key })
							: t('fit.soundsLike', { key: itsKey })}
						{clashes ? t('fit.keyClash', { key: base.key }) : t('fit.keyFits', { key: base.key })}
					</p>
					{#if clashes}
						<label class="tick">
							<input type="checkbox" bind:checked={moveKey} />
							<span>{t('fit.moveKey', { key: itsKey })}</span>
						</label>
					{/if}
				</div>
			{/if}
			{#if several}
				<label class="tick">
					<input type="checkbox" bind:checked={cut} />
					<span>{t('fit.cut')}</span>
				</label>
			{/if}
			{#if others > 0}
				<label class="tick">
					<input type="checkbox" bind:checked={same} />
					<span>
						{t('fit.same', { count: others })}
						<small>{t('fit.sameNote')}</small>
					</span>
				</label>
			{/if}
		{/if}
	{/if}

	{#snippet actions()}
		<button type="button" class="ghost out danger" onclick={takeOut}>{t('fit.takeOut')}</button>
		<button type="button" class="hear" disabled={listening || applying} onclick={hear}>
			<Icon name={heard ? 'stop' : 'play'} size={15} />
			{applying ? t('fit.stretching') : heard ? c('stop') : t('fit.hear')}
		</button>
		<button type="button" class="primary" onclick={done}>{c('done')}</button>
	{/snippet}
</Dialog>

<style>
	.file {
		padding: 10px 12px;
		border-radius: 10px;
		background: var(--stem-fill);
		color: var(--stem);
	}
	.which {
		display: flex;
		align-items: baseline;
		gap: 12px;
	}
	.of {
		flex: none;
		font-family: var(--mono);
		font-size: 0.74rem;
		color: var(--stem-text);
	}
	.name {
		flex: 1;
		overflow: hidden;
		font-size: 0.8rem;
		font-weight: 600;
		text-overflow: ellipsis;
		white-space: nowrap;
		color: var(--stem-text);
	}
	.wave {
		height: 44px;
		margin-top: 6px;
	}
	.line {
		display: flex;
		align-items: center;
		gap: 14px;
		margin-top: 14px;
	}
	.line label {
		margin: 0;
	}
	.line select {
		width: auto;
		height: 36px;
		padding-block: 0;
		font-size: 0.86rem;
	}
	.busy {
		margin: 26px 0 10px;
	}
	fieldset {
		display: grid;
		gap: 6px;
		margin: 18px 0 0;
		padding: 0;
		border: 0;
	}
	legend,
	h3 {
		margin-bottom: 8px;
		padding: 0;
		font-size: 0.88rem;
		font-weight: 650;
	}
	.tempo {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px;
		margin-bottom: 6px;
	}
	.how {
		font-size: 0.8rem;
		color: var(--muted);
	}
	.unsure {
		color: var(--warn);
	}
	.choice {
		display: flex;
		align-items: flex-start;
		gap: 12px;
		margin: 0;
		padding: 10px 13px;
		border: 1px solid var(--line-2);
		border-radius: 10px;
		color: var(--text);
		cursor: pointer;
	}
	.choice:hover {
		border-color: var(--tick);
	}
	.choice.on {
		border-color: var(--signal);
	}
	.choice:has(input:focus-visible) {
		outline: 2px solid var(--signal);
		outline-offset: 2px;
	}
	input[type='radio'] {
		width: 17px;
		height: 17px;
		margin: 2px 0 0;
		accent-color: var(--signal);
	}
	input[type='radio']:focus-visible {
		outline: none;
		box-shadow: none;
	}
	.choice span {
		display: grid;
		gap: 1px;
	}
	.choice b {
		font-weight: 600;
	}
	small {
		font-size: 0.78rem;
		font-weight: 400;
		color: var(--muted);
	}
	.key {
		margin-top: 18px;
	}
	.key h3 {
		margin-bottom: 4px;
	}
	.key p {
		font-size: 0.84rem;
		color: var(--muted);
	}
	.tick small {
		display: block;
		margin-top: 2px;
		font-size: 0.78rem;
		color: var(--muted);
	}
	.tick {
		display: flex;
		align-items: center;
		gap: 10px;
		margin: 10px 0 0;
		font-size: 0.84rem;
		font-weight: 500;
		color: var(--text);
	}
	.key + .tick {
		margin-top: 16px;
	}
	.out {
		margin-right: auto;
	}
	.hear {
		display: inline-flex;
		align-items: center;
		gap: 8px;
	}
</style>
