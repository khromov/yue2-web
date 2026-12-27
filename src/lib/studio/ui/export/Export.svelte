<!--
	Export: what leaves the studio. On the left what, how much of it and in which form, and the one key
	that makes it and then saves it; on the right the file itself: what goes in, what to look at first,
	and, once it is made, the sound to listen to. Everything it holds on to is in desk.svelte.ts.
-->
<script lang="ts">
	import { onMount, tick } from 'svelte';
	import { fixed } from '../../../i18n/i18n.svelte';
	import { formatBytes } from '../../../ui/format';
	import type { WavFormat } from '../../../yue2/wav';
	import { cleanName, type AudioFormat } from '../../audio/export';
	import { gainToDb } from '../../audio/sound';
	import { commonTexts } from '../../i18n/common';
	import { exportTexts } from '../../i18n/export';
	import { wholeSong } from '../../make/jobs';
	import { LONGEST } from '../../audio/sound';
	import { studio } from '../../state/studio.svelte';
	import { errorText } from '../../state/texts';
	import { timeText } from '../kit/clock';
	import Empty from '../kit/Empty.svelte';
	import Icon from '../kit/Icon.svelte';
	import { dbSpoken } from '../kit/level-text';
	import { platform } from '../kit/platform.svelte';
	import ProgressBar from '../kit/ProgressBar.svelte';
	import Segmented from '../kit/Segmented.svelte';
	import { matches, typesIn } from '../kit/shortcuts';
	import { checksFor } from './checks';
	import Checks from './Checks.svelte';
	import { desk, exporter, player } from './desk.svelte';
	import { sectionNames, songName } from '../shared/names';
	import { lyricsName, lyricsOf, midiName, projectName, soundName } from './files';
	import { fileKey, sectionsIn, whatGoes } from './going';
	import KindList from './KindList.svelte';
	import { besideOthers } from './measure';
	import { isSound, MIX_FORMATS, STEM_FORMATS, type Kind } from './kinds';
	import { midiLanes, soundLanes } from './lanes';
	import { LYRICS_STYLES, type LyricsStyle } from './lyrics-text';
	import { originsOf } from './origins';
	import { PARTS, runOfPart, type Part, spanSeconds } from './parts';
	import ProjectContents from './ProjectContents.svelte';
	import Publish from './Publish.svelte';
	import { projectBytes, soundBytes } from './sizes';
	import SongMap from './SongMap.svelte';

	const { t } = exportTexts;

	const p = $derived(studio.project);
	const choices = $derived(desk.choices);
	const kind = $derived(choices.kind);

	// ---------------------------------------------------------------------------- which part

	const { view, transport } = studio;
	const partial = $derived(p.sections.length > 1 && kind !== 'project');
	const wanted = $derived(
		partial ? runOfPart(p, desk.part, view.run, transport.loopRange) : wholeSong(p)
	);
	const part = $derived(wanted && partial ? desk.part : 'song');
	const run = $derived(wanted ?? wholeSong(p));
	const names = $derived(sectionNames(p.sections));

	function choosePart(next: Part) {
		// something has to be chosen for it to mean anything: where the song stands
		if (next === 'sections' && !view.run) {
			const here = transport.sectionId ?? p.sections[0]?.id;
			if (here) view.selectSection(here);
		}
		desk.part = next;
	}

	// ---------------------------------------------------------------------------- what goes out

	const lost = $derived([...studio.found.missing, ...exporter.lost]);
	const going = $derived(whatGoes(p, run, lost));
	const format = $derived(kind === 'stems' ? choices.stems : choices.mix);
	const key = $derived(isSound(kind) ? fileKey(going, kind, format) : '');
	const made = $derived(
		exporter.made?.projectId === p.id && exporter.made.key === key ? exporter.made : null
	);
	const seconds = $derived(spanSeconds(going.span));
	const mixFacts = $derived(kind === 'mix' ? (made?.sounds[0]?.facts ?? null) : null);

	const making = $derived(
		new Set(studio.queue.jobs.filter((j) => j.active).flatMap((j) => j.sectionIds))
	);
	const checks = $derived(
		checksFor(kind, p, run, {
			states: studio.sectionStates,
			lost,
			making,
			guide: studio.setup.values.guide !== 'off',
			going
		})
	);

	const lanes = $derived(
		isSound(kind)
			? soundLanes(going)
			: kind === 'midi'
				? midiLanes(p, run, going, { chords: t('chords'), tune: t('tune') })
				: []
	);
	const sections = $derived(
		sectionsIn(p, run, studio.starts, going.span).map((s) => ({ ...s, name: names[s.index] }))
	);
	const lyrics = $derived(kind === 'lyrics' ? lyricsOf(p, run, choices.lyrics) : '');

	/** Why there is nothing to export of this kind; null: there is. */
	const nothing = $derived.by(() => {
		if (isSound(kind)) {
			if (going.heard.length) return going.span.to - going.span.from > LONGEST ? 'long' : null;
			if (going.left.length) return 'muted';
			return part === 'song' ? 'sound' : 'soundHere';
		}
		if (kind === 'midi') return lanes.length ? null : 'midi';
		if (kind === 'lyrics')
			return p.sections.slice(run.first, run.last + 1).some((s) => s.lyrics.trim())
				? null
				: 'lyrics';
		return null;
	});

	const name = $derived.by(() => {
		if (isSound(kind)) return soundName(p, run, kind, format);
		if (kind === 'midi') return midiName(p, run);
		return kind === 'lyrics' ? lyricsName(p, run) : projectName(p);
	});
	/** Of a long name the song's gives way, not which part of it this is or what kind of file. */
	const title = $derived.by(() => {
		const song = cleanName(songName(p));
		return name.startsWith(song)
			? { song, rest: name.slice(song.length) }
			: { song: name, rest: '' };
	});
	/** "about 26 MB" until it is made; '' where it is next to nothing. */
	const size = $derived.by(() => {
		if (made) return formatBytes(made.file.size);
		const about = (bytes: number) => t('about', { size: formatBytes(bytes) });
		if (kind === 'mix') return about(soundBytes(seconds, format));
		if (kind === 'stems') return about(soundBytes(seconds, format) * (going.heard.length + 1));
		return kind === 'project' ? about(projectBytes(p)) : '';
	});

	// ---------------------------------------------------------------------------- the key

	const { work } = $derived(exporter);
	/** Of what is shown here, not of another kind. */
	const done = $derived(work && work.kind === kind ? work.done : null);
	let place = $state<HTMLElement>();
	/** What the last file was saved as, or what went wrong, belongs to the choices it was made with. */
	const told = $derived([kind, format, name].join('\n'));
	let toldFor = $state('');
	const recent = $derived(toldFor === told);

	/** The key that is pressed gives way to another: whoever is there with the keyboard stays there. */
	async function press(what: () => Promise<void> | void) {
		toldFor = told;
		const result = what();
		await stay();
		await result;
		await stay();
	}
	async function stay() {
		await tick();
		const { activeElement: at } = document;
		if (!at || at === document.body) place?.querySelector('button')?.focus();
	}

	function go() {
		if (nothing) return;
		switch (kind) {
			case 'mix':
			case 'stems':
				return made ? exporter.saveMade(p, run) : exporter.make(p, run, kind, format);
			case 'midi':
				return exporter.saveMidi(p, run);
			case 'lyrics':
				return exporter.saveLyrics(p, run, choices.lyrics);
			case 'project':
				return exporter.saveProject(p);
		}
	}

	// ---------------------------------------------------------------------------- listening

	// the files another song left behind
	$effect(() => {
		if (exporter.made && exporter.made.projectId !== p.id) exporter.forget();
	});
	// what is heard is what is shown, and never two things at once
	$effect(() => {
		if (!made || transport.playing) player.clear();
	});
	onMount(() => {
		desk.open();
		return () => player.clear();
	});

	/** The focus came where it is with the pointer. */
	let clicked = false;

	/**
	 * The space bar is the file's as long as that is what is listened to. As everywhere in the studio,
	 * somebody who went to a key with Tab means that one.
	 */
	function space(e: KeyboardEvent) {
		if (e.key === 'Tab') clicked = false;
		if (!matches(e, 'space', platform.mac) || typesIn(e.target)) return;
		if (!clicked && (e.target as Element).closest?.('button, a, input, [role="slider"]')) return;
		const sound = made?.sounds.find((s) => s.id === player.current);
		if (!sound) return;
		e.preventDefault();
		e.stopPropagation();
		if (!e.repeat) void player.toggle(sound.id, sound.blob);
	}

	/** Below this the limiter's work can't be heard. */
	const HELD_BACK = 3;
</script>

<svelte:window onkeydowncapture={space} onpointerdowncapture={() => (clicked = true)} />

<div class="export">
	<div class="choices">
		<h2 class="sr">{t('title')}</h2>
		<KindList value={kind} onchoose={(next: Kind) => desk.choose({ kind: next })} />

		{#if partial}
			<div class="field">
				<span class="label">{t('part')}</span>
				<Segmented
					label={t('part')}
					stretch
					value={part}
					options={PARTS.map((value) => ({
						value,
						label: t(`part.${value}`),
						disabled: value === 'loop' && !transport.loopRange,
						note: value === 'loop' && !transport.loopRange ? t('part.noLoop') : undefined
					}))}
					onchange={choosePart}
				/>
				{#if part === 'sections'}<p class="note">{t('part.chosen')}</p>{/if}
			</div>
		{/if}

		{#if kind === 'mix'}
			<div class="field">
				<span class="label">{t('format')}</span>
				<Segmented
					label={t('format')}
					stretch
					value={choices.mix}
					options={MIX_FORMATS.map((value) => ({ value, label: t(`format.${value}`) }))}
					onchange={(mix: AudioFormat) => desk.choose({ mix })}
				/>
				<p class="note">{t(`format.${choices.mix}.what`)}</p>
			</div>
		{:else if kind === 'stems'}
			<div class="field">
				<span class="label">{t('format')}</span>
				<Segmented
					label={t('format')}
					stretch
					value={choices.stems}
					options={STEM_FORMATS.map((value) => ({ value, label: t(`format.${value}`) }))}
					onchange={(stems: WavFormat) => desk.choose({ stems })}
				/>
				<p class="note">{t('stems.what')}</p>
			</div>
		{:else if kind === 'lyrics'}
			<div class="field">
				<span class="label">{t('lyrics')}</span>
				<Segmented
					label={t('lyrics')}
					stretch
					value={choices.lyrics}
					options={LYRICS_STYLES.map((value) => ({ value, label: t(`lyrics.${value}`) }))}
					onchange={(style: LyricsStyle) => desk.choose({ lyrics: style })}
				/>
			</div>
		{/if}

		<div class="go" bind:this={place}>
			{#if work}
				<ProgressBar
					label={t(`making.${work.kind}`)}
					value={work.done}
					text="{Math.round(work.done * 100)} %"
				/>
				<button type="button" onclick={() => exporter.cancel()}>
					{commonTexts.t('cancel')}
				</button>
			{:else}
				<button type="button" class="primary" disabled={!!nothing} onclick={() => void press(go)}>
					<Icon name={isSound(kind) && !made ? 'make' : 'download'} size={18} />
					{isSound(kind) && !made ? t('make') : t('save')}
				</button>
			{/if}
			<div class="told" aria-live="polite">
				{#if exporter.problem && recent}
					<p class="problem">
						<Icon name="error" size={17} />
						<span>
							{t('failed')}
							{errorText(exporter.problem)}
							{#if exporter.problem.code === 'sound-missing'}{t('failed.lost')}{/if}
						</span>
					</p>
				{:else if exporter.saved && recent}
					<p class="note"><Icon name="check" size={16} />{t('saved')}</p>
				{:else if made}
					<p class="note">{t('ready')}</p>
				{:else if isSound(kind) && !work && !nothing}
					<p class="note">{t('first')}</p>
				{/if}
			</div>
		</div>
	</div>

	<div class="file">
		<header>
			<h3 title={name}><span>{title.song}</span>{title.rest}</h3>
			<p class="facts">
				{#if isSound(kind)}<span>
						{timeText(made ? (made.sounds[0].facts?.seconds ?? seconds) : seconds, false)}
					</span>{/if}
				{#if size && !nothing}<span>{size}</span>{/if}
			</p>
		</header>

		{#if nothing}
			<div class="nothing">
				<Empty
					level={3}
					small
					icon={nothing === 'muted' ? 'mute' : nothing === 'lyrics' ? 'edit' : 'sound'}
					title={t(`nothing.${nothing}`)}
				>
					{t(`nothing.${nothing}.what`)}
					{#snippet actions()}
						{@const to =
							nothing === 'muted'
								? 'levels'
								: nothing === 'lyrics' || nothing === 'midi'
									? 'song'
									: 'stems'}
						{#if nothing !== 'long'}
							<button type="button" onclick={() => view.setTab(to)}>{t(`goto.${to}`)}</button>
						{/if}
					{/snippet}
				</Empty>
			</div>
		{:else}
			<Checks {checks} />

			{#if isSound(kind) || kind === 'midi'}
				<SongMap
					{lanes}
					{sections}
					{made}
					{done}
					mix={isSound(kind)}
					each={kind === 'stems'}
					tall={kind === 'midi'}
				/>
			{:else if kind === 'lyrics'}
				<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
				<pre tabindex="0" aria-label={name}>{lyrics}</pre>
			{:else}
				<ProjectContents />
			{/if}

			{#if made && player.failed}<p class="note">{t('notPlayed')}</p>{/if}
			{#if mixFacts}
				{@const { loudness, peak } = mixFacts}
				<div class="how">
					{#if loudness !== null}
						{@const beside = besideOthers(loudness)}
						<p>{t(`loudness.${beside}`)}</p>
						{#if beside === 'quieter' || beside === 'muchQuieter'}
							<button type="button" class="small" onclick={() => studio.view.setTab('levels')}>
								<Icon name="levels" size={14} />{t('loudness.toLevels')}
							</button>
						{/if}
					{/if}
					<small>
						{#if loudness !== null}
							{t('loudness.figure', { lufs: fixed(loudness, 1).replace('-', '−') })} ·
						{/if}
						{t('peak')}
						{dbSpoken(peak ? gainToDb(peak) : -Infinity)}
					</small>
				</div>
			{/if}
			{#if made && made.limiter.reduction >= HELD_BACK}
				<p class="note aside">
					{t('heldBack', { db: fixed(made.limiter.reduction, 1) })}
				</p>
			{/if}
			{#if made && made.lowered > 0}
				<p class="note aside">{t('lowered', { db: fixed(made.lowered, 1) })}</p>
			{/if}

			{#if isSound(kind)}<Publish origins={originsOf(p, going.takeIds)} />{/if}
		{/if}
	</div>
</div>

<style>
	.export {
		display: grid;
		grid-template-columns: 348px minmax(0, 1fr);
		align-items: start;
		gap: 32px;
		width: 100%;
		max-width: 1560px;
		margin: 0 auto;
		padding: 24px 28px 28px;
	}
	.choices {
		position: sticky;
		top: 24px;
		display: grid;
		gap: 18px;
	}
	.field {
		display: grid;
		gap: 7px;
	}
	.label {
		margin: 0;
	}
	.note {
		display: flex;
		gap: 7px;
		font-size: 0.78rem;
		line-height: 1.5;
		color: var(--muted);
		text-wrap: pretty;
	}
	.note > :global(svg) {
		margin-top: 1px;
	}
	/* always in reach, however low the window */
	.go {
		position: sticky;
		bottom: 0;
		z-index: 1;
		display: grid;
		gap: 10px;
		margin-top: -8px;
		padding: 10px 0 12px;
		background: var(--bg);
	}
	.go .primary {
		display: flex;
		align-items: center;
		justify-content: center;
		gap: 10px;
		min-height: 50px;
		border-radius: 12px;
		font-family: var(--display);
		font-size: 0.98rem;
		font-weight: 650;
		letter-spacing: -0.01em;
	}
	.told {
		min-height: 1.2rem;
	}
	.problem {
		display: flex;
		gap: 9px;
		font-size: 0.84rem;
		line-height: 1.5;
		text-wrap: pretty;
	}
	.problem > :global(svg) {
		margin-top: 2px;
		color: var(--err);
	}

	.file {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: 16px;
		min-width: 0;
	}
	header {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		gap: 24px;
		min-height: 40px;
	}
	h3 {
		display: flex;
		min-width: 0;
		padding-block: 4px;
		font-family: var(--display);
		font-size: 1.5rem;
		font-weight: 600;
		letter-spacing: -0.025em;
		line-height: 1.25;
		white-space: pre;
	}
	h3 span {
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.facts {
		flex: none;
		display: flex;
		gap: 18px;
		font-family: var(--mono);
		font-size: 0.84rem;
		color: var(--muted);
	}
	.nothing {
		display: grid;
		min-height: 320px;
		border: 1px solid var(--line);
		border-radius: var(--desk-radius);
		background: var(--well);
	}
	pre {
		max-width: 680px;
		max-height: 66vh;
		margin: 0;
		padding: 26px 30px;
		border-radius: 6px;
		background: var(--paper);
		color: var(--ink);
		font-family: var(--mono);
		font-size: 0.84rem;
		line-height: 1.65;
		white-space: pre-wrap;
		overflow: auto;
	}
	.how {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 6px 14px;
	}
	.how p {
		font-size: 0.88rem;
	}
	.how button {
		display: inline-flex;
		align-items: center;
		gap: 7px;
	}
	.how small {
		flex-basis: 100%;
		font-size: 0.76rem;
		font-variant-numeric: tabular-nums;
		color: var(--muted);
	}
	.aside {
		max-width: 78ch;
	}
	.sr {
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip-path: inset(50%);
	}

	@media (max-width: 1180px) {
		.export {
			grid-template-columns: 300px minmax(0, 1fr);
			gap: 24px;
			padding: 20px 20px 32px;
		}
		h3 {
			font-size: 1.2rem;
		}
	}
	@media (max-width: 820px) {
		.export {
			grid-template-columns: minmax(0, 1fr);
		}
		.choices {
			position: static;
		}
	}
</style>
