<!--
	A section of the song: what it is and how long, its chords over its tune, its words. In `compact`
	(while a section is moved) only its head.
-->
<script lang="ts">
	import { tick } from 'svelte';
	import type { Attachment } from 'svelte/attachments';
	import { songTexts } from '../../i18n/song';
	import { commonTexts } from '../../i18n/common';
	import type { SectionLyrics } from '../../lyrics/meter';
	import { ownBehind, type SectionState } from '../../make/stale';
	import { MOST_BARS } from '../../make/sections';
	import { beatsPerBar, SECTION_KINDS, type Note, type Section } from '../../model';
	import { studio } from '../../state/studio.svelte';
	import { staleText } from '../../state/texts';
	import { isSung } from '../../theory/score';
	import Icon from '../kit/Icon.svelte';
	import IconButton from '../kit/IconButton.svelte';
	import Menu from '../kit/Menu.svelte';
	import type { MenuEntry } from '../kit/menu';
	import Stepper from '../kit/Stepper.svelte';
	import { toasts } from '../kit/toast-list.svelte';
	import type { SectionTune } from '../../state/tunes.svelte';
	import { trackNames } from '../shared/names';
	import PianoRoll from '../shared/PianoRoll.svelte';
	import { goTo } from '../shell/frame.svelte';
	import { undoAction } from '../shell/news.svelte';
	import ChordRow from './ChordRow.svelte';
	import { desk, heardBeat, hearSection, hearsSection, isHeard, setBars } from './desk.svelte';
	import LyricsEditor from './LyricsEditor.svelte';
	import { rangeOf } from './outline';
	import { hasChords, placesOf } from './row';
	import StrengthPopover from './StrengthPopover.svelte';
	import TuneBar from './TuneBar.svelte';
	import TuneLine from './TuneLine.svelte';

	let {
		section,
		index,
		name,
		start,
		perLine,
		report,
		state: made,
		tune,
		compact,
		grip,
		onheard
	}: {
		section: Section;
		index: number;
		/** "Verse 2" */
		name: string;
		/** Where it begins, in beats of the song. */
		start: number;
		perLine: number;
		report: SectionLyrics | undefined;
		/** What of it was made, and whether that is out of date. */
		state: SectionState | undefined;
		/** What is sung in it, or would be. */
		tune: SectionTune;
		compact: boolean;
		/** Makes the handle one: moving is the list's work. */
		grip: Attachment<HTMLElement>;
		/** What plays has come to it. */
		onheard: () => void;
	} = $props();

	const { t } = songTexts;
	const { t: c } = commonTexts;
	const id = $props.id();
	let card: HTMLElement;

	const p = $derived(studio.project);
	const selected = $derived(studio.view.isSelected(section.id));
	const last = $derived(p.sections.length - 1);
	const playing = $derived(hearsSection(section.id));

	const tuneOpen = $derived(desk.tuneOf === section.id);
	const kind = $derived(isSung(section) ? 'vocals' : 'lead');
	/** As high as its notes ask for, so that it seldom scrolls inside the sheet that does. */
	const rollHeight = $derived.by(() => {
		const { low, high } = rangeOf(tune.notes);
		return Math.max(330, Math.min(480, 130 + (high - low + 5) * 14));
	});

	let roll: HTMLElement | undefined = $state();
	/** Into sight, and the keyboard onto its first note. */
	async function openTune() {
		studio.view.selectSection(section.id);
		desk.tuneOf = section.id;
		await tick();
		roll?.scrollIntoView({ block: 'nearest' });
		const first = roll?.querySelector<HTMLElement>('[role="option"]');
		(first ?? roll?.querySelector<HTMLElement>('[role="listbox"]'))?.focus({ preventScroll: true });
	}
	async function closeTune() {
		desk.tuneOf = null;
		await tick();
		const back =
			card.querySelector<HTMLElement>('.outline') ?? card.querySelector<HTMLElement>('.kind');
		back?.focus({ preventScroll: true });
	}

	/** The bar a cut goes before: that of the chosen chord, else the middle. */
	const cutAt = $derived.by(() => {
		const { chordPlace } = studio.view;
		const bar =
			chordPlace?.sectionId === section.id
				? Math.floor(chordPlace.beat / beatsPerBar(p.meter) + 1e-6)
				: 0;
		return bar > 0 && bar < section.bars ? bar : Math.floor(section.bars / 2);
	});

	/** The stems chosen by the person that are all that is old in it; '': it is the band's music. */
	const own = $derived.by(() => {
		const names = trackNames(p.tracks);
		return ownBehind(p, index)
			.map((x) => names[x.id])
			.join(', ');
	});
	/** Only once there is a song for a section to be behind. */
	const news = $derived.by(() => {
		if (!made || !p.songs.some((s) => s.kind === 'band')) return null;
		if (made.reasons.length) {
			const what = made.reasons.map(staleText).join(', ');
			return own ? t('card.behind', { stems: own, what }) : t('card.changed', { what });
		}
		return made.silent ? t('card.silent') : made.open ? t('card.open') : null;
	});
	/** For this section and not for all of them: that is said once, elsewhere. */
	const job = $derived.by(() => {
		const found = studio.queue.jobFor({ sectionId: section.id });
		return found?.kind === 'sections' ? found : null;
	});

	/** It is gone with all that is on it: said with the way back, and the focus goes to its neighbour. */
	function remove() {
		const gone = name;
		const cards = card.closest('ol');
		if (!studio.edits.removeSection(section.id)) return;
		toasts.show({
			text: () => t('card.removed', { name: gone }),
			action: undoAction(),
			key: 'section'
		});
		requestAnimationFrame(() => {
			const left = cards?.querySelectorAll('[data-section]') ?? [];
			left[Math.min(index, left.length - 1)]?.querySelector<HTMLElement>('.kind')?.focus();
		});
	}

	const kinds: MenuEntry[] = $derived(
		SECTION_KINDS.map((k) => ({
			label: c(`section.${k}`),
			checked: k === section.kind,
			onselect: () => void studio.edits.setSectionKind(section.id, k)
		}))
	);

	const why = $derived(
		studio.queue.whyNot({ ...studio.queue.sectionsOrder({ first: index, last: index })! })
	);
	const more: MenuEntry[] = $derived([
		{
			label: t('card.up'),
			icon: 'up',
			disabled: index === 0,
			onselect: () => void studio.edits.moveSection(section.id, index - 1)
		},
		{
			label: t('card.down'),
			icon: 'down',
			disabled: index === last,
			onselect: () => void studio.edits.moveSection(section.id, index + 1)
		},
		null,
		{
			label: tune.from === 'own' ? t('tune.edit') : t('tune.write'),
			icon: 'note',
			onselect: () => void openTune()
		},
		{
			label: t('card.progressions'),
			icon: 'queue',
			onselect: () => {
				studio.view.selectSection(section.id);
				desk.panel = 'progressions';
			}
		},
		{
			label: t('card.clearChords'),
			icon: 'close',
			disabled: !hasChords(section.chords),
			onselect: () =>
				void studio.edits.setChords(section.id, [
					{ chord: '', beats: section.bars * beatsPerBar(p.meter) }
				])
		},
		...(studio.transport.hasSound
			? [
					null,
					{
						label: c('make.sectionAgain'),
						icon: 'make' as const,
						disabled: why !== null,
						onselect: () =>
							void studio.queue.makeSections(
								{ first: index, last: index },
								{ tune: studio.tunes.choice }
							)
					}
				]
			: [])
	]);
</script>

<section
	bind:this={card}
	class={['card', { selected, compact }]}
	data-section={section.id}
	aria-labelledby="{id}-name"
	onfocusin={() => {
		if (!selected) studio.view.selectSection(section.id);
	}}
>
	<header>
		<button
			type="button"
			class="grip"
			aria-label={t('card.move', { name })}
			title={t('card.moveTip')}
			disabled={!studio.canEdit}
			{@attach grip}
			onkeydown={(e) => {
				const by = { ArrowUp: -1, ArrowDown: 1 }[e.key];
				if (!by) return;
				e.preventDefault();
				e.stopPropagation();
				studio.edits.moveSection(section.id, index + by);
				// it is moved in the page, and lets go of the focus on its way
				const { currentTarget } = e;
				requestAnimationFrame(() => currentTarget instanceof HTMLElement && currentTarget.focus());
			}}
		>
			<Icon name="drag" size={18} />
		</button>
		<h3 id="{id}-name">
			<Menu label={t('card.kind')} entries={kinds}>
				{#snippet trigger(props)}
					<button type="button" class="kind" disabled={!studio.canEdit} {...props}>
						{name}{#if studio.canEdit}<Icon name="down" size={14} />{/if}
					</button>
				{/snippet}
			</Menu>
		</h3>
		{#if compact}
			<span class="length">{c('bars', { count: section.bars })}</span>
		{:else}
			<Stepper
				label={t('card.bars', { name })}
				value={section.bars}
				min={1}
				max={MOST_BARS}
				unit={t('unit.bars', { count: section.bars })}
				disabled={!studio.canEdit}
				onchange={(bars: number) => setBars(section, bars)}
			/>
			{#if job}
				<span class="news live">{t(job.status === 'running' ? 'card.making' : 'card.waits')}</span>
			{:else if news}
				<span class={['news', { stale: made?.reasons.length }]}>{news}</span>
			{/if}
			<div class="keys">
				<IconButton
					icon={playing ? 'stop' : 'play'}
					label={playing ? c('stop') : t('card.play', { name })}
					pressed={playing || undefined}
					why={hasChords(section.chords) ? null : t('card.noChords')}
					onclick={() => hearSection(section.id)}
				/>
				<span class="rule"></span>
				<StrengthPopover {section} {name} />
				<IconButton
					icon="split"
					label={section.bars > 1 ? t('card.split', { name, bar: cutAt + 1 }) : t('card.splitNone')}
					disabled={section.bars < 2 || !studio.canEdit}
					onclick={() => studio.edits.splitSection(section.id, cutAt)}
				/>
				<IconButton
					icon="copy"
					label={t('card.copy', { name })}
					disabled={!studio.canEdit}
					onclick={() => {
						const copy = studio.edits.copySection(section.id);
						if (copy) studio.view.selectSection(copy);
					}}
				/>
				<IconButton
					icon="trash"
					label={t('card.remove', { name })}
					disabled={!studio.canEdit}
					onclick={remove}
				/>
				<Menu label={t('card.more', { name })} entries={more} align="end">
					{#snippet trigger(props)}
						<IconButton
							icon="more"
							label={t('card.more', { name })}
							disabled={!studio.canEdit}
							{...props}
						/>
					{/snippet}
				</Menu>
			</div>
		{/if}
	</header>
	{#if !compact}
		<div class="body">
			<ChordRow {section} {name} {start} {perLine} {onheard}>
				{#snippet under(line)}
					{#if tune.notes.length && !tuneOpen}
						<TuneLine {tune} {line} {name} {kind} onopen={openTune} />
					{/if}
				{/snippet}
			</ChordRow>
			{#if tuneOpen}
				<div class="tune" data-stem={kind} bind:this={roll}>
					<TuneBar {tune} {section} {start} onclose={closeTune} />
					<div class="roll" style:height="{rollHeight}px">
						<PianoRoll
							notes={tune.notes}
							beats={section.bars * beatsPerBar(p.meter)}
							meter={p.meter}
							key={p.key}
							chords={placesOf(section.chords, section.bars, p.meter)}
							label={t('tune.of', { name })}
							around={67}
							guide={tune.from !== 'own'}
							disabled={!studio.canEdit}
							running={isHeard()}
							beat={() => {
								const beat = heardBeat(p, studio.starts);
								return beat === null ? null : beat - start;
							}}
							onchange={(notes: Note[]) => {
								studio.edits.setTune(section.id, notes);
								studio.edits.end();
							}}
							onseek={(beat: number) => goTo(start + beat)}
							onaudition={(pitch: number) => void studio.transport.previewNote(pitch)}
						/>
					</div>
				</div>
			{/if}
			{#if section.kind !== 'lead' || section.lyrics}
				<LyricsEditor {section} {name} {report} />
			{/if}
		</div>
	{/if}
</section>

<style>
	.card {
		border: 1px solid var(--line);
		border-radius: var(--desk-radius);
		background: var(--panel);
		box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.035);
		transition: border-color 0.15s;
	}
	.card.selected {
		border-color: var(--signal-line);
	}
	header {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: 4px 10px;
		min-height: 48px;
		padding: 8px 10px 4px 6px;
	}
	.compact header {
		min-height: 40px;
		padding-block: 4px;
	}
	.grip {
		display: grid;
		place-items: center;
		width: 24px;
		height: 32px;
		padding: 0;
		border: 0;
		background: none;
		box-shadow: none;
		color: var(--faint);
		cursor: grab;
		touch-action: none;
	}
	.grip:hover:not(:disabled) {
		background: none;
		color: var(--text);
	}
	h3 {
		margin-left: -6px;
	}
	.kind {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		height: 32px;
		padding: 0 8px;
		border-color: transparent;
		background: none;
		box-shadow: none;
		font-family: var(--display);
		font-size: 0.92rem;
		font-weight: 600;
		letter-spacing: -0.01em;
	}
	.kind:hover:not(:disabled) {
		border-color: transparent;
		background: var(--panel-3);
	}
	.kind:disabled {
		opacity: 1;
		cursor: default;
	}
	.kind :global(svg) {
		color: var(--faint);
	}
	.length {
		font-size: 0.8rem;
		color: var(--muted);
	}
	.news {
		font-size: 0.76rem;
		color: var(--muted);
	}
	.news.stale {
		padding: 2px 9px;
		border-radius: 6px;
		color: var(--text);
		background:
			repeating-linear-gradient(-45deg, rgba(255, 255, 255, 0.11) 0 3px, transparent 3px 8px),
			var(--panel-2);
	}
	.news.live {
		color: var(--signal);
	}
	.keys {
		display: flex;
		align-items: center;
		gap: 2px;
		margin-left: auto;
	}
	.rule {
		width: 1px;
		height: 18px;
		margin: 0 5px;
		background: var(--line-2);
	}
	.body {
		display: grid;
		gap: 12px;
		padding: 4px 13px 12px 16px;
	}
	.tune {
		border: 1px solid var(--line-2);
		border-radius: 10px;
		overflow: hidden;
	}
	.tune > :global(.tools) {
		padding: 10px 12px 2px;
	}
</style>
