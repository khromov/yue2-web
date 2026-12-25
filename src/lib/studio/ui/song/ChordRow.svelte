<!--
	A section's chords over its bars, a line of bars after the other. A press chooses a place and lets
	its chord be heard; a double press, Enter or a letter types into it; its end is pulled longer or
	shorter, and the chord itself pulled to another place. `under` lies below each line of bars (the
	tune), so that both keep one time.
-->
<script lang="ts">
	import { tick, type Snippet } from 'svelte';
	import type { Attachment } from 'svelte/attachments';
	import { songTexts } from '../../i18n/song';
	import { beatsPerBar, type Section } from '../../model';
	import { studio } from '../../state/studio.svelte';
	import { prettyChord } from '../../theory/chords';
	import { placeChords, SAME, type PlacedChord } from '../../theory/spans';
	import { dragged, type DragHandlers } from '../kit/dragged';
	import { onFrame } from '../kit/frames';
	import Icon from '../kit/Icon.svelte';
	import Menu from '../kit/Menu.svelte';
	import type { MenuEntry } from '../kit/menu';
	import { underPointer } from '../kit/popover';
	import { hearChord, heardBeat, isHeard } from './desk.svelte';
	import * as place from './place.svelte';
	import {
		barsOf,
		beatOf,
		edgeNear,
		linesOf,
		moved,
		placeAt,
		stepOf,
		stretched,
		type Line
	} from './row';
	import { beginsChord, readTyped } from './typed';

	let {
		section,
		name,
		start,
		perLine,
		under,
		onheard
	}: {
		section: Section;
		/** "Verse 2" */
		name: string;
		/** Where the section begins, in beats of the song. */
		start: number;
		/** Bars on a line. */
		perLine: number;
		under?: Snippet<[Line]>;
		/** What plays has come to this section. */
		onheard?: () => void;
	} = $props();

	const { t } = songTexts;
	const id = $props.id();
	const meter = $derived(studio.project.meter);
	const bar = $derived(beatsPerBar(meter));

	/** The chords as a hand has them while it pulls at one. */
	let draft = $state.raw<PlacedChord[] | null>(null);
	/** The one that is pulled, and before which place it would go. */
	let lifted = $state<{ index: number; to: number } | null>(null);
	const places = $derived(draft ?? place.placesIn(section));
	const lines = $derived(linesOf(places, section.bars, meter, perLine));

	const chosen = $derived.by(() => {
		const { chordPlace } = studio.view;
		return chordPlace?.sectionId === section.id ? placeAt(places, chordPlace.beat) : -1;
	});

	let root: HTMLElement;

	// -------------------------------------------------------------------------------- the pointer

	/** Beats from the section's start under the pointer: on the line it is nearest to. */
	function beatUnder(e: PointerEvent): number {
		const boxes = [...root.children].map((system) => system.getBoundingClientRect());
		const below = boxes.findIndex((b) => e.clientY < b.bottom);
		const i = below < 0 ? boxes.length - 1 : below;
		const share = (e.clientX - boxes[i].left) / boxes[i].width;
		return (lines[i].bar + Math.min(1, Math.max(0, share)) * lines[i].bars) * bar;
	}

	function pull(): DragHandlers | null {
		let index = -1;
		let end = false;
		const before = places;
		return {
			start(e) {
				const target = e.target as Element;
				const cell = target.closest<HTMLElement>('[data-place]');
				if (!cell || typing) return false;
				index = Number(cell.dataset.place);
				end = target.closest('[data-end]') !== null;
			},
			move(_dx, _dy, e) {
				if (!studio.canEdit) return;
				const beat = beatUnder(e);
				if (end) draft = placeChords(stretched(before, index, beat, meter));
				else if (before[index].chord) lifted = { index, to: edgeNear(before, beat) };
			},
			end(wasPulled, e) {
				const done = draft;
				const to = lifted;
				draft = null;
				lifted = null;
				if (e.type === 'pointercancel') return;
				if (!wasPulled) {
					if (!end) press(index);
				} else if (done) place.setRow(section.id, done, before[index].start);
				else if (to) {
					const row = moved(before, to.index, to.to);
					const at = to.to > to.index ? to.to - 1 : to.to;
					place.setRow(section.id, row, placeChords(row)[at]?.start ?? 0);
				}
				focus();
			}
		};
	}

	function press(index: number) {
		const p = places[index];
		if (!p) return;
		place.choose(section.id, p);
		if (p.chord) hearChord(p.chord);
	}

	// -------------------------------------------------------------------------------- the keyboard

	const cellOf = (index: number) =>
		root.querySelector<HTMLElement>(`[data-place="${index}"][data-begins]`);

	/** The chosen place gets the focus, once the row has changed. */
	function focus() {
		void tick().then(() => cellOf(chosen)?.focus());
	}

	/** What a key does on a place; false: nothing here. */
	function act(e: KeyboardEvent, index: number): boolean {
		const step = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
		const over = { ArrowUp: -1, ArrowDown: 1 }[e.key];
		if (e.metaKey || e.ctrlKey) return false;
		if (step) {
			if (chosen !== index) place.choose(section.id, places[index]);
			if (e.altKey) place.shift(step as 1 | -1);
			else if (e.shiftKey) place.stretch(step * stepOf(meter));
			else if (places[index + step]) place.choose(section.id, places[index + step]);
		} else if (over && !e.altKey && !e.shiftKey) {
			const beat = places[index].start + over * perLine * bar;
			if (beat < 0 || beat >= section.bars * bar) return false;
			place.choose(section.id, places[placeAt(places, beat)]);
		} else if (e.altKey) return false;
		else if (e.key === 'Home') place.choose(section.id, places[0]);
		else if (e.key === 'End') place.choose(section.id, places[places.length - 1]);
		else if (e.key === 'Enter' || e.key === 'F2') return write(index);
		else if (e.key === 'Delete' || e.key === 'Backspace') {
			place.choose(section.id, places[index]);
			place.clear();
		} else if (e.key.toLowerCase() === 's') {
			place.choose(section.id, places[index]);
			place.split();
		} else if (beginsChord(e.key)) return write(index, e.key.toUpperCase());
		else return false;
		focus();
		return true;
	}

	// -------------------------------------------------------------------------------- typing

	let typing = $state<{ index: number; text: string; wrong: string | null } | null>(null);

	function write(index: number, text = places[index].chord): boolean {
		if (!studio.canEdit) return false;
		place.choose(section.id, places[index]);
		typing = { index, text, wrong: null };
		return true;
	}

	/** Puts in what was typed. `on`: the focus goes back to the row. */
	function take(on: boolean) {
		if (!typing) return;
		const { chords, unknown } = readTyped(typing.text);
		if (unknown !== null) {
			if (on) typing.wrong = unknown;
			else typing = null;
			return;
		}
		const { index } = typing;
		typing = null;
		if (chords.length > 1 || chords[0] !== places[index].chord || on)
			place.putAll(section, index, chords);
		if (on) focus();
	}

	function typed(e: KeyboardEvent) {
		e.stopPropagation();
		if (e.key === 'Enter' || (e.key === 'Tab' && !e.shiftKey)) {
			e.preventDefault();
			take(true);
		} else if (e.key === 'Escape') {
			e.preventDefault();
			typing = null;
			focus();
		}
	}

	/** A double click types on the place under it: not between the lines, nor in what is being typed. */
	function twice(e: MouseEvent) {
		// not the event's target: that is the row, which holds the pointer from the press on
		const under = document.elementFromPoint(e.clientX, e.clientY);
		const cell = under?.closest<HTMLElement>('[data-place]');
		if (!cell || !root.contains(cell) || under!.closest('input')) return;
		write(Number(cell.dataset.place));
	}

	const ready = (field: HTMLInputElement) => {
		field.focus();
		// a letter typed on the place begins another chord; else it is about the one that is there, which
		// the first letter replaces
		if (field.value === places[typing!.index].chord) field.select();
	};

	// -------------------------------------------------------------------------------- the menu

	let menuAt = $state<{ x: number; y: number } | null>(null);
	let menuOpen = $state(false);
	const entries: MenuEntry[] = $derived.by(() => {
		const p = places[chosen];
		if (!p) return [];
		const locked = !studio.canEdit;
		const after = (work: () => void) => () => {
			work();
			focus();
		};
		return [
			{
				label: t('chord.type'),
				icon: 'edit',
				disabled: locked,
				onselect: () => void write(chosen)
			},
			{
				label: t('chord.split'),
				icon: 'split',
				shortcut: 's',
				disabled: locked || p.beats < 2 * stepOf(meter) - SAME,
				onselect: after(place.split)
			},
			null,
			{
				label: t('chord.left'),
				icon: 'previous',
				shortcut: 'alt+arrowleft',
				disabled: locked || chosen === 0,
				onselect: after(() => place.shift(-1))
			},
			{
				label: t('chord.right'),
				icon: 'next',
				shortcut: 'alt+arrowright',
				disabled: locked || chosen === places.length - 1,
				onselect: after(() => place.shift(1))
			},
			null,
			{
				label: t('chord.clear'),
				icon: 'close',
				shortcut: 'delete',
				disabled: locked || !p.chord,
				onselect: after(place.clear)
			}
		];
	});

	// -------------------------------------------------------------------------------- what plays

	let live = $state(-1);

	/** What plays, in beats from the section's start; null: it is elsewhere. */
	function heardHere(): number | null {
		const beat = heardBeat(studio.project, studio.starts);
		const at = beat === null ? -1 : beat - start;
		return at >= 0 && at < section.bars * bar ? at : null;
	}

	$effect(() => {
		if (!isHeard()) return;
		const stop = onFrame(() => {
			const at = heardHere();
			if (at !== null && live < 0) onheard?.();
			live = at === null ? -1 : placeAt(places, at);
		});
		return () => {
			stop();
			live = -1;
		};
	});

	/** A line's playhead, while what plays is on it. The line is asked for: it is another with every edit. */
	const playhead =
		(line: () => Line): Attachment<HTMLElement> =>
		(head) => {
			if (!isHeard()) return;
			const stop = onFrame(() => {
				const at = heardHere();
				const { bar: first, bars } = line();
				const share = at === null ? -1 : (at / bar - first) / bars;
				head.hidden = share < 0 || share >= 1;
				if (!head.hidden) head.style.left = `${share * 100}%`;
			});
			return () => {
				stop();
				head.hidden = true;
			};
		};

	/** "Verse 2, bar 3: Am, 2 beats" */
	const spoken = (p: PlacedChord) => {
		const [first, last] = barsOf(p, meter);
		const beat = beatOf(p, meter);
		const where =
			last > first
				? t('place.bars', { first, last })
				: beat > 1
					? t('place.beat', { bar: first, beat })
					: t('place.bar', { bar: first });
		return `${name}, ${where}: ${p.chord ? prettyChord(p.chord) : t('chord.none')}`;
	};
</script>

<div
	bind:this={root}
	class={['row', { pulled: lifted || draft }]}
	role="group"
	aria-label={t('chords.of', { name })}
	{@attach dragged(pull)}
	ondblclick={twice}
>
	{#each lines as line, i (line.bar)}
		<div class="system" style:width="{(line.bars / perLine) * 100}%">
			<ol class="ruler" aria-hidden="true">
				{#each { length: line.bars }, n (n)}<li>{line.bar + n + 1}</li>{/each}
			</ol>
			<div class="chords">
				{#each line.cells as c (c.index)}
					{@const width = c.to - c.from}
					{@const whole = line.bars * bar}
					<div
						class={['cell', { last: c.to > whole - SAME }]}
						style:left="{(c.from / whole) * 100}%"
						style:width="{(width / whole) * 100}%"
						data-place={c.index}
					>
						{#if typing?.index === c.index && c.begins}
							<input
								type="text"
								class="type"
								bind:value={typing.text}
								autocomplete="off"
								autocapitalize="off"
								spellcheck="false"
								aria-label={spoken(c)}
								aria-invalid={typing.wrong !== null}
								aria-describedby={typing.wrong !== null ? `${id}-wrong` : undefined}
								onkeydown={typed}
								oninput={() => typing && (typing.wrong = null)}
								onblur={() => take(false)}
								{@attach ready}
							/>
							{#if typing.wrong !== null}
								<p class="wrong" id="{id}-wrong" role="alert">
									{t('chord.unknown', { text: typing.wrong })}
								</p>
							{/if}
						{:else}
							<button
								type="button"
								class={[
									'chord',
									{
										none: !c.chord,
										long: width > bar + SAME,
										chosen: c.index === chosen,
										live: c.index === live,
										lifted: lifted?.index === c.index,
										'goes-on': !c.ends,
										came: !c.begins
									}
								]}
								data-place={c.index}
								data-begins={c.begins || undefined}
								aria-label={spoken(c)}
								aria-pressed={c.index === chosen}
								aria-hidden={!c.begins || undefined}
								tabindex={c.begins && c.index === Math.max(0, chosen) ? 0 : -1}
								style:--n={Math.max(2, prettyChord(c.chord).length)}
								onclick={(e) => {
									// a pointer's press is over in end()
									if (e.detail === 0) press(c.index);
								}}
								onkeydown={(e) => {
									if (!act(e, c.index)) return;
									e.preventDefault();
									e.stopPropagation();
								}}
								oncontextmenu={underPointer((at) => {
									place.choose(section.id, c);
									menuAt = at;
									menuOpen = true;
								})}
							>
								{#if c.chord}
									<span class={['name', { dim: !c.begins }]}>{prettyChord(c.chord)}</span>
								{:else}<Icon name="plus" size={14} />{/if}
							</button>
							{#if c.ends && c.index < places.length - 1 && studio.canEdit}
								<span class="end" data-end title={t('chord.stretch')}></span>
							{/if}
						{/if}
					</div>
				{/each}
				{#if lifted}
					{@const edge =
						places[lifted.to]?.start ??
						places[places.length - 1].start + places[places.length - 1].beats}
					{@const at = edge / bar - line.bar}
					{#if at >= 0 && (at < line.bars || (at === line.bars && i === lines.length - 1))}
						<span class="drop" style:left="{(at / line.bars) * 100}%"></span>
					{/if}
				{/if}
			</div>
			{@render under?.(line)}
			<span class="playhead" hidden {@attach playhead(() => line)}></span>
		</div>
	{/each}
</div>
<Menu label={t('chord.menu')} {entries} at={menuAt} bind:open={menuOpen} />

<style>
	.row {
		display: grid;
		gap: 10px;
		touch-action: pan-y;
		user-select: none;
	}
	.system {
		position: relative;
	}
	.ruler {
		display: flex;
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.ruler li {
		flex: 1;
		height: 15px;
		padding-left: 5px;
		border-left: 1px solid var(--line-2);
		font-family: var(--mono);
		font-size: 0.64rem;
		line-height: 12px;
		color: var(--faint);
	}
	.chords {
		position: relative;
		height: 46px;
	}
	.cell {
		position: absolute;
		top: 0;
		bottom: 0;
		padding-right: 3px;
		container-type: inline-size;
	}
	.cell.last {
		padding-right: 0;
	}
	.chord {
		display: flex;
		align-items: center;
		justify-content: center;
		width: 100%;
		height: 100%;
		padding: 0;
		overflow: hidden;
		border-color: var(--line-2);
		border-radius: 8px;
		cursor: pointer;
		/* as large as the name has room for */
		font-size: clamp(0.66rem, calc(140cqi / var(--n)), 1.06rem);
		font-weight: 620;
		letter-spacing: -0.01em;
	}
	/* over several bars: its name where it begins, as on a lead sheet */
	.chord.long {
		justify-content: flex-start;
		padding-left: 16px;
	}
	.chord:active:not(:disabled) {
		transform: none;
	}
	.chord.none {
		border-style: dashed;
		background: transparent;
		box-shadow: none;
		color: var(--faint);
	}
	.chord.none:hover:not(:disabled) {
		color: var(--text);
		background: var(--panel-2);
	}
	.chord.goes-on {
		border-right-style: dashed;
		border-top-right-radius: 0;
		border-bottom-right-radius: 0;
	}
	.chord.came {
		border-left-style: dashed;
		border-top-left-radius: 0;
		border-bottom-left-radius: 0;
	}
	.dim {
		color: var(--faint);
	}
	.chord.live,
	.chord.live:hover:not(:disabled) {
		border-color: var(--signal-line);
		background: var(--signal-soft);
		color: var(--signal);
	}
	.chord.chosen,
	.chord.chosen:hover:not(:disabled) {
		border-color: var(--signal);
		box-shadow: inset 0 0 0 1px var(--signal);
	}
	.chord:focus-visible {
		outline-offset: 3px;
	}
	.chord.lifted {
		opacity: 0.35;
	}
	.pulled .chord {
		cursor: grabbing;
	}

	/* the end of a chord: between two keys, wider to catch than to see */
	.end {
		position: absolute;
		z-index: 1;
		top: 0;
		bottom: 0;
		right: -5px;
		width: 12px;
		cursor: ew-resize;
	}
	.end::after {
		content: '';
		position: absolute;
		top: 11px;
		bottom: 11px;
		left: 5px;
		width: 2px;
		border-radius: 2px;
		background: var(--text);
		opacity: 0;
		transition: opacity 0.12s;
	}
	.end:hover::after {
		opacity: 1;
	}
	.drop {
		position: absolute;
		z-index: 2;
		top: -4px;
		bottom: -4px;
		width: 3px;
		margin-left: -3px;
		border-radius: 3px;
		background: var(--text);
		pointer-events: none;
	}

	.type,
	.type:hover:not(:disabled) {
		width: 100%;
		min-width: 64px;
		height: 100%;
		position: relative;
		z-index: 3;
		padding: 0 8px;
		border-color: var(--signal);
		border-radius: 8px;
		font-weight: 620;
		text-align: center;
	}
	.wrong {
		position: absolute;
		z-index: 5;
		top: calc(100% + 6px);
		left: 0;
		width: max-content;
		max-width: 260px;
		padding: 7px 10px;
		border: 1px solid var(--line-2);
		border-radius: 8px;
		background: var(--panel-3);
		box-shadow: var(--shadow-float);
		font-size: 0.78rem;
		line-height: 1.4;
	}

	/* over the ruler and the tune; the chord between them is lit instead, its name stays clear */
	.playhead {
		--gap: 61px;
		position: absolute;
		z-index: 2;
		top: 0;
		bottom: 0;
		width: 2px;
		margin-left: -1px;
		background: linear-gradient(
			var(--signal) 14px,
			transparent 14px var(--gap),
			var(--signal) var(--gap)
		);
		pointer-events: none;
	}
</style>
