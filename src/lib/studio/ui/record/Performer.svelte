<!--
	Who sings or plays the notes: a voice with the section's words or an instrument, in which style and
	onto which stem; then the takes that came of it, to listen to and to choose from.
-->
<script lang="ts">
	import { untrack } from 'svelte';
	import type { Clip, StemKind, Take, Track } from '../../model';
	import type { Run } from '../../make/jobs';
	import { soloStyle } from '../../make/takes';
	import { studio } from '../../state/studio.svelte';
	import { errorText, refusalText } from '../../state/texts';
	import { commonTexts } from '../../i18n/common';
	import { recordTexts } from '../../i18n/record';
	import Icon from '../kit/Icon.svelte';
	import IconButton from '../kit/IconButton.svelte';
	import ProgressBar from '../kit/ProgressBar.svelte';
	import Segmented from '../kit/Segmented.svelte';
	import { stemIcon } from '../kit/stems';
	import { findingsOf, findingText } from '../shared/findings';
	import { jobLine, shareOf, takeText } from '../shared/jobs';
	import { trackNames } from '../shared/names';
	import { wordsFor } from './perform';

	let {
		track,
		clip,
		take,
		run,
		place,
		notes,
		ready
	}: {
		track: Track;
		clip: Clip;
		take: Take;
		/** The sections it lies over; null: none. */
		run: Run | null;
		place: string;
		/** How many there are. */
		notes: number;
		/** The notes are found. */
		ready: boolean;
	} = $props();

	const { t } = recordTexts;
	const { t: c } = commonTexts;
	const { queue, setup, transport, edits, view } = studio;
	const p = $derived(studio.project);

	const KINDS = ['vocals', 'lead', 'guitar', 'bass', 'piano', 'keys', 'strings'] as const;
	type Kind = (typeof KINDS)[number];
	const isKind = (kind: StemKind): kind is Kind => (KINDS as readonly StemKind[]).includes(kind);
	/** What was hummed is most often meant for a voice; a file or a MIDI track says what it is. */
	let kind = $state<Kind>(untrack(() => (isKind(track.kind) ? track.kind : 'vocals')));
	/** The person's own words; null: the usual ones for the instrument. */
	let words = $state<string | null>(null);
	/** A track's id, or '' for one of its own. */
	let onto = $state<string | null>(null);
	let takes = $state(setup.values.takes.stem);

	const names = $derived(trackNames(p.tracks));
	const there = $derived(p.tracks.filter((x) => x.kind === kind && x.id !== track.id));
	const target = $derived(there.find((x) => x.id === (onto ?? there[0]?.id)) ?? null);
	const style = $derived(words ?? (target?.style || soloStyle(kind, p.style)));
	const sung = $derived(run ? wordsFor(p, studio.lyrics, run, notes) : null);

	const order = $derived(
		run &&
			queue.stemOrder(target?.id ?? null, run, {
				stem: kind,
				style,
				takes,
				notes: { from: 'take', takeId: take.id }
			})
	);
	const why = $derived.by(() => {
		if (!run) return t('who.nowhere');
		if (!ready) return t('who.wait');
		if (!notes) return t('who.noNotes');
		const refusal = order && queue.whyNot(order);
		return refusal ? refusalText(refusal) : null;
	});

	/** Jobs that were asked for from this take's notes, the newest last. */
	const jobs = $derived(
		queue.jobs.filter(
			(j) =>
				j.projectId === p.id &&
				j.order.kind === 'stem' &&
				j.order.notes.from === 'take' &&
				j.order.notes.takeId === take.id
		)
	);
	const job = $derived(jobs.at(-1) ?? null);
	/** What they made, as it lies in the song now. */
	const made = $derived.by(() => {
		const songs = new Set(jobs.flatMap((j) => [...j.songIds]));
		return p.tracks.flatMap((x) =>
			x.clips.flatMap((own) =>
				own.takes.flatMap((made, i) =>
					made.origin.type === 'solo' && songs.has(made.origin.songId)
						? [{ track: x, clip: own, take: made, number: i + 1 }]
						: []
				)
			)
		);
	});
	const both = $derived(
		made.some((m) => m.clip.active === m.take.id) && clip.active === take.id && !track.mute
	);

	/** What came of it is looked for as soon as it is there. */
	const shown = (heading: HTMLElement) => {
		heading.closest('.scroll')!.scrollTop = heading.offsetTop;
	};

	function make() {
		if (!run || why) return;
		// a stem of its own has to be there before anything is made for it
		const trackId = target?.id ?? edits.addTrack(kind);
		if (!trackId) return;
		if (target && words !== null && words.trim() !== target.style)
			edits.setTrackStyle(target.id, words.trim());
		else if (!target) edits.setTrackStyle(trackId, style.trim());
		edits.end();
		onto = trackId;
		queue.makeStem(trackId, run, {
			style: style.trim(),
			takes,
			notes: { from: 'take', takeId: take.id }
		});
	}
</script>

<div class="who">
	<div class="scroll">
		<fieldset class="kinds">
			<legend class="sr-only">{t('who.legend')}</legend>
			{#each KINDS as k (k)}
				<label data-stem={k} class={{ on: kind === k }}>
					<input
						type="radio"
						class="sr-only"
						name="performer"
						value={k}
						bind:group={kind}
						onchange={() => {
							words = null;
							onto = null;
						}}
					/>
					<Icon name={stemIcon(k)} size={20} />
					<span>{k === 'vocals' ? t('who.voice') : c(`stem.${k}`)}</span>
				</label>
			{/each}
		</fieldset>

		{#if kind === 'vocals' && sung}
			<div class="lyrics">
				{#if sung.fit === 'none'}
					<p class="note warn"><Icon name="warning" size={16} />{t('who.noWords', { place })}</p>
				{:else}
					<p class="lines">{sung.lines.join('\n')}</p>
					<!-- without notes it is too early to tell -->
					{@const crowded = sung.fit === 'crowded' && notes > 0}
					<p class={['note', { warn: crowded }]}>
						{#if crowded}<Icon name="warning" size={16} />{/if}
						{t('who.count', { syllables: sung.syllables, notes })}
						{#if crowded}{t('who.crowded')}{:else if sung.fit === 'bare'}{t('who.bare')}{/if}
					</p>
				{/if}
				<button type="button" class="ghost small" onclick={() => view.setTab('song')}>
					{t('who.editWords')}
				</button>
			</div>
		{/if}

		<label for="performer-style">{t('who.style')}</label>
		<textarea
			id="performer-style"
			rows="2"
			value={style}
			aria-describedby="performer-style-note"
			oninput={(e) => (words = e.currentTarget.value)}></textarea>
		<p class="hint" id="performer-style-note">{t('who.styleNote')}</p>

		{#if there.length}
			<label for="performer-onto" class="onto">{t('who.onto')}</label>
			<select
				id="performer-onto"
				value={target?.id ?? ''}
				onchange={(e) => (onto = e.currentTarget.value)}
			>
				{#each there as x (x.id)}
					<option value={x.id}>{t('who.asTakes', { track: names[x.id] })}</option>
				{/each}
				<option value="">{t('who.ownStem')}</option>
			</select>
		{/if}

		{#if made.length}
			<h4 {@attach shown}>{t('who.made')}</h4>
			<ul>
				{#each made as m (m.take.id)}
					{@const heard = transport.isAuditioned(m.take.id)}
					{@const name = c('take', { n: m.number })}
					<li class={{ active: m.clip.active === m.take.id }} data-stem={m.track.kind}>
						<IconButton
							icon={heard ? 'stop' : 'play'}
							label={heard ? t('take.stop') : t('take.play', { take: name })}
							onclick={() => transport.listen({ type: 'take', takeId: m.take.id, alone: false })}
						/>
						<span class="what">
							<b>{name}</b>
							<small>
								{findingsOf(p, m.track, m.clip, m.take).map(findingText).join(' · ')}
							</small>
						</span>
						{#if m.clip.active === m.take.id}
							<span class="plays"><Icon name="check" size={14} />{t('take.plays')}</span>
						{:else}
							<button
								type="button"
								class="small"
								disabled={!studio.canEdit}
								aria-label={t('take.chooseThis', { take: name })}
								onclick={() => edits.chooseTake(m.clip.id, m.take.id)}
							>
								{t('who.use')}
							</button>
						{/if}
					</li>
				{/each}
			</ul>
			{#if both}
				<div class="both">
					<span>{t('who.both')}</span>
					<button type="button" class="small" onclick={() => edits.chooseTake(clip.id, null)}>
						{t('who.silence')}
					</button>
				</div>
			{/if}
		{/if}

		{#if notes && run}
			<div class="tune">
				<button
					type="button"
					class="small"
					disabled={!studio.canEdit}
					onclick={() => edits.useAsTune(take.id)}
				>
					{t('who.asTune', { place })}
				</button>
				<p class="hint">{t('who.asTuneNote')}</p>
			</div>
		{/if}
	</div>

	<footer>
		<div class="state" role="status">
			{#if job?.active}
				<div class="job">
					<ProgressBar
						label={jobLine(job, queue)}
						value={job.status === 'running' ? shareOf(job) : 0}
						text={takeText(job)}
					/>
				</div>
				<button type="button" class="ghost small" onclick={() => queue.cancel(job.id)}>
					{c('stop')}
				</button>
			{:else if job?.status === 'failed'}
				<p class="note bad">
					<Icon name="error" size={16} />{job.error
						? errorText(job.error)
						: job.refusal
							? refusalText(job.refusal)
							: t('perform.failed')}
				</p>
				<button type="button" class="small" onclick={() => queue.retry(job.id)}>
					{c('tryAgain')}
				</button>
			{:else}
				<p>{why ?? t('who.promise')}</p>
			{/if}
		</div>
		<div class="go">
			<Segmented
				label={t('who.takes')}
				options={[1, 2, 4].map((n) => ({ value: n, label: String(n) }))}
				bind:value={takes}
			/>
			<button type="button" class="primary" disabled={!!why || !!job?.active} onclick={make}>
				<Icon name="make" size={18} />{c('make.takes', { count: takes })}
			</button>
		</div>
	</footer>
</div>

<style>
	.who {
		display: flex;
		flex: 1;
		flex-direction: column;
		min-height: 0;
	}
	.scroll {
		position: relative;
		flex: 1;
		min-height: 0;
		overflow-y: auto;
		padding: 2px 18px 18px;
		scrollbar-width: thin;
		scrollbar-color: var(--line-2) transparent;
	}
	.kinds {
		display: grid;
		grid-template-columns: repeat(4, 1fr);
		gap: 6px;
		margin: 0 0 16px;
		padding: 0;
		border: 0;
	}
	.kinds label {
		position: relative;
		display: grid;
		justify-items: center;
		gap: 6px;
		margin: 0;
		padding: 10px 2px 8px;
		border: 1px solid var(--line-2);
		border-radius: 9px;
		font-size: 0.74rem;
		font-weight: 550;
		color: var(--muted);
		cursor: pointer;
	}
	.kinds label span {
		max-width: 100%;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.kinds label > :global(svg) {
		color: var(--stem);
	}
	.kinds label:hover {
		border-color: var(--tick);
		color: var(--text);
	}
	.kinds .on {
		border-color: var(--signal);
		color: var(--text);
	}
	.kinds label:has(:focus-visible) {
		outline: 2px solid var(--signal);
		outline-offset: 2px;
	}
	.lyrics {
		margin-bottom: 16px;
	}
	.lines {
		max-height: 9.6em;
		overflow-y: auto;
		padding: 9px 12px;
		border-radius: 9px;
		background: var(--well);
		font-family: var(--mono);
		font-size: 0.78rem;
		line-height: 1.6;
		white-space: pre-line;
	}
	.lyrics .ghost {
		margin: 4px 0 0 -10px;
	}
	.note {
		margin-top: 8px;
		font-size: 0.8rem;
		line-height: 1.5;
		color: var(--muted);
	}
	.note > :global(svg) {
		display: inline-block;
		margin-right: 6px;
		vertical-align: -3px;
	}
	.warn > :global(svg) {
		color: var(--warn);
	}
	.bad > :global(svg) {
		color: var(--err);
	}
	textarea {
		padding: 8px 11px;
		font-size: 0.84rem;
		line-height: 1.5;
		resize: none;
	}
	.onto {
		margin-top: 14px;
	}
	select {
		height: 36px;
		padding-block: 0;
		font-size: 0.84rem;
	}
	.state {
		display: flex;
		align-items: center;
		gap: 10px;
		min-height: 36px;
	}
	.state .job {
		flex: 1;
		min-width: 0;
	}
	.state .note {
		flex: 1;
		margin: 0;
	}
	.state button {
		flex: none;
	}
	h4 {
		margin: 0;
		padding: 20px 0 8px;
		font-size: 0.84rem;
		font-weight: 650;
	}
	ul {
		display: grid;
		gap: 5px;
		margin: 0;
		padding: 0;
		list-style: none;
	}
	li {
		display: flex;
		align-items: center;
		gap: 8px;
		min-height: 46px;
		padding: 5px 10px 5px 5px;
		border: 1px solid transparent;
		border-radius: 9px;
		background: var(--stem-fill);
	}
	li.active {
		border-color: var(--signal);
		background: var(--stem-fill-2);
	}
	.what {
		flex: 1;
		display: grid;
		min-width: 0;
		font-size: 0.82rem;
		line-height: 1.35;
	}
	.what b {
		font-weight: 600;
	}
	.what small {
		font-size: 0.74rem;
		color: var(--stem-text);
	}
	.plays {
		display: inline-flex;
		align-items: center;
		gap: 5px;
		font-size: 0.76rem;
		color: var(--signal);
	}
	.both {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
		margin-top: 10px;
		font-size: 0.8rem;
		line-height: 1.45;
		color: var(--muted);
	}
	.both button {
		flex: none;
	}
	.tune {
		margin-top: 18px;
		padding-top: 16px;
		border-top: 1px solid var(--line);
	}
	footer {
		padding: 12px 18px 16px;
		border-top: 1px solid var(--line);
	}
	footer p {
		font-size: 0.78rem;
		line-height: 1.5;
		color: var(--muted);
	}
	.go {
		display: flex;
		align-items: center;
		gap: 10px;
		margin-top: 11px;
	}
	.go .primary {
		display: inline-flex;
		flex: 1;
		align-items: center;
		justify-content: center;
		gap: 8px;
		min-width: 0;
		height: 38px;
		padding-inline: 10px;
		white-space: nowrap;
	}
	@media (max-width: 1180px) {
		.kinds label {
			padding-inline: 0;
			font-size: 0.68rem;
		}
		.go .primary > :global(svg) {
			display: none;
		}
	}
</style>
