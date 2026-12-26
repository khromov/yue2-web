<!--
	Notes over time to look at and to correct: a line that was heard in a recording, or a section's
	tune. Bars and chords above, the key's rows lighter than the others, and under them the sound the
	notes were heard in, on the same scale. What a drag or a key does is in roll.ts.

	Put data-stem on something around it for the notes' colour. It has no undo of its own: every
	change is given to `onchange` once it is done, and the notes shown are always the ones it is given.
-->
<script lang="ts">
	import { tick, type Snippet } from 'svelte';
	import type { Attachment } from 'svelte/attachments';
	import type { Peaks } from '../../audio/peaks';
	import { rollTexts } from '../../i18n/roll';
	import { beatsPerBar, type ChordSpan, type Meter, type Note } from '../../model';
	import { prettyChord } from '../../theory/chords';
	import { keyOf } from '../../theory/keys';
	import { mod, pitchName } from '../../theory/notes';
	import { placeChords } from '../../theory/spans';
	import { dragged as dragging, type DragHandlers } from '../kit/dragged';
	import { onFrame } from '../kit/frames';
	import Icon from '../kit/Icon.svelte';
	import IconButton from '../kit/IconButton.svelte';
	import Popover from '../kit/Popover.svelte';
	import Segmented from '../kit/Segmented.svelte';
	import { visiblePart } from '../kit/wave';
	import Waveform from '../kit/Waveform.svelte';
	import {
		add,
		addAfter,
		dragged,
		GRIDS,
		isOneVoice,
		join,
		keyRows,
		move,
		neighbour,
		notesIn,
		remove,
		rowsFor,
		sameNotes,
		split,
		strays,
		stretch,
		toGrid,
		toKey,
		type Chosen,
		type Grid
	} from './roll';

	let {
		notes,
		beats,
		inside,
		meter,
		key,
		chords = [],
		label,
		wave = null,
		firstBar = 1,
		around = 60,
		disabled = false,
		guide = false,
		beat,
		running = false,
		tools,
		onchange,
		onseek,
		onaudition
	}: {
		/** In quarter notes from the roll's start. */
		notes: readonly Note[];
		/** How long it is, in quarter notes. */
		beats: number;
		/** Where notes may be, when that is not everywhere; the rest is dimmed. */
		inside?: { from: number; to: number };
		meter: Meter;
		key: string;
		chords?: readonly ChordSpan[];
		/** What these notes are, for screen readers. */
		label: string;
		/** The sound under them: its frames over the roll's whole length. */
		wave?: { peaks: Peaks | null; from: number; to: number } | null;
		/** The number of its first bar. */
		firstBar?: number;
		/** The pitch in the middle while there are no notes. */
		around?: number;
		disabled?: boolean;
		/** Nobody wrote these notes: they are drawn lighter, and are the person's with the first change. */
		guide?: boolean;
		/** Where it plays, in quarter notes from the roll's start; asked every frame while `running`. */
		beat?: () => number | null;
		running?: boolean;
		/** At the front of the bar with the tools: what plays it. */
		tools?: Snippet;
		onchange: (notes: Note[]) => void;
		onseek?: (beat: number) => void;
		/** A note was pressed or changed its pitch: let it be heard. */
		onaudition?: (pitch: number) => void;
	} = $props();

	const { t } = rollTexts;
	const KEYS = 46;
	const RULER = 40;

	let scroller: HTMLElement;
	let field: HTMLElement;
	let room = $state.raw({ width: 0, height: 0 });
	let left = $state(0);
	let zoom = $state(1);
	let grid = $state<Grid>(0.5);
	let picked = $state.raw<number[]>([]);
	let draft = $state.raw<Chosen | null>(null);
	let box = $state.raw<{ from: number; to: number; low: number; high: number } | null>(null);
	let said = $state('');

	const all = $derived(draft?.notes ?? notes);
	const chosen = $derived((draft?.chosen ?? picked).filter((i) => i < all.length));
	const one = $derived(isOneVoice(notes));
	const span = $derived(inside ?? { from: 0, to: beats });
	const how = $derived({ ...span, one, grid });
	const off = $derived(strays(notes, key, chords));

	// ---------------------------------------------------------------------------- the picture

	// while a note is dragged the rows stay where they are
	const bottom = $derived(wave ? 54 : 0);
	const high = $derived(Math.max(0, room.height - RULER - bottom - 2));
	const rows = $derived(rowsFor(notes, around, Math.floor(high / 21)));
	const count = $derived(rows.high - rows.low + 1);
	const pitches = $derived(Array.from({ length: count }, (_, i) => rows.high - i));
	const rowHeight = $derived(Math.max(13, Math.min(24, high / count)));
	const fit = $derived(Math.max(8, (room.width - KEYS - 2) / beats));
	const scale = $derived(Math.min(240, fit * zoom));
	const width = $derived(beats * scale);
	const bar = $derived(beatsPerBar(meter));
	const bars = $derived(Array.from({ length: Math.ceil(beats / bar - 1e-6) }, (_, i) => i * bar));
	const signature = $derived(keyOf(key).signature);
	const isIn = $derived(keyRows(key));
	const tonic = $derived(keyOf(key).tonic);
	const placed = $derived(placeChords(chords).filter((c) => c.chord && c.start < beats));
	const top = (pitch: number) => (rows.high - pitch) * rowHeight;
	const name = (pitch: number) => pitchName(pitch, signature);
	const isBlack = (pitch: number) => [1, 3, 6, 8, 10].includes(mod(pitch, 12));

	const seen = $derived(visiblePart(0, width, { left, width: room.width }));

	const measured: Attachment<HTMLElement> = (node) => {
		const measure = () => (room = { width: node.clientWidth, height: node.clientHeight });
		const seen = new ResizeObserver(measure);
		seen.observe(node);
		return () => seen.disconnect();
	};

	/** The playhead, there only while it plays: every frame in its place. */
	const playing: Attachment<HTMLElement> = (head) =>
		onFrame(() => {
			const now = beat?.() ?? null;
			head.hidden = now === null || now < 0 || now > beats;
			if (now === null || head.hidden) return;
			const x = now * scale;
			head.style.transform = `translateX(${x}px)`;
			// it turns the page when it comes to its edge
			const shown = scroller.clientWidth - KEYS;
			if (x > scroller.scrollLeft + shown - 20 || x < scroller.scrollLeft)
				scroller.scrollLeft = Math.max(0, x - shown * 0.1);
		});

	function zoomBy(by: number) {
		const middle = (scroller.scrollLeft + (room.width - KEYS) / 2) / scale;
		zoom = Math.max(1, Math.min(240 / fit, zoom * by));
		void tick().then(() => (scroller.scrollLeft = middle * scale - (room.width - KEYS) / 2));
	}

	// ---------------------------------------------------------------------------- changing

	const place = (n: Note) =>
		t('note.place', {
			note: name(n.pitch),
			bar: firstBar + Math.floor((n.start + 1e-6) / bar),
			beat: Math.floor((((n.start + 1e-6) % bar) * meter.unit) / 4) + 1
		});

	function commit(next: Chosen, tell = false) {
		draft = null;
		picked = next.chosen;
		if (!sameNotes(next.notes, notes)) onchange(next.notes);
		if (!tell) return;
		const first = next.notes[next.chosen[0]];
		if (!first) return;
		said = next.chosen.length > 1 ? t('note.several', { count: next.chosen.length }) : place(first);
		void tick().then(focusChosen);
	}

	/** The keyboard stays on the note it works on. */
	function focusChosen() {
		const note = field.querySelector<HTMLElement>(`[data-i="${chosen[0] ?? 0}"]`);
		if (!note || !field.contains(document.activeElement)) return;
		note.focus({ preventScroll: true });
		note.scrollIntoView({ block: 'nearest', inline: 'nearest' });
	}

	const hear = (next: Chosen) => {
		const n = next.notes[next.chosen[0]];
		if (n) onaudition?.(n.pitch);
	};

	const act = {
		/** Behind the last of the chosen ones; into an empty roll at its beginning. */
		add: () => {
			const last = chosen.at(-1) ?? notes.length - 1;
			const next = addAfter(notes, last, notes[last]?.pitch ?? around, how);
			commit(next, true);
			hear(next);
		},
		split: () => commit(split(notes, chosen, grid), true),
		join: () => commit(join(notes, chosen), true),
		remove: () => commit(remove(notes, chosen), true),
		key: () => commit(toKey(notes, chosen, key, chords), true),
		grid: () => commit(toGrid(notes, chosen, grid || 0.25), true),
		/** All of them where none is chosen. */
		pitch(semitones: number) {
			const own = chosen.length ? chosen : notes.map((_, i) => i);
			const next = move(notes, own, { semitones }, how);
			commit(chosen.length ? next : { ...next, chosen: [] }, chosen.length > 0);
			if (chosen.length) hear(next);
		},
		time: (by: number) => commit(move(notes, chosen, { beats: by }, how), true),
		length: (by: number) =>
			commit(stretch(notes, chosen, 'end', by, { ...how, grid: grid || 0.25 }), true)
	};

	// ---------------------------------------------------------------------------- the pointer

	const at = (e: { clientX: number; clientY: number }) => {
		const r = field.getBoundingClientRect();
		return {
			beat: (e.clientX - r.left) / scale,
			pitch: Math.max(
				rows.low,
				Math.min(rows.high, rows.high - Math.floor((e.clientY - r.top) / rowHeight))
			)
		};
	};

	function handlers(): DragHandlers | null {
		if (disabled) return null;
		const from = notes;
		let own: number[] = [];
		let x = 0;
		let y = 0;
		let mode: 'move' | 'start' | 'end' | 'box' | 'pick' = 'box';
		let held = -1;
		let start = { beat: 0, pitch: 0 };
		let before: number[] = [];
		let pitch = 0;
		return {
			start(e) {
				start = at(e);
				const note = (e.target as Element).closest<HTMLElement>('[data-i]');
				const more = e.shiftKey || e.metaKey || e.ctrlKey;
				before = more ? chosen : [];
				if (!note) return;
				held = Number(note.dataset.i);
				pitch = from[held].pitch;
				if (more) {
					mode = 'pick';
					picked = chosen.includes(held)
						? chosen.filter((i) => i !== held)
						: [...chosen, held].sort((a, b) => a - b);
					return;
				}
				own = chosen.includes(held) ? chosen : [held];
				picked = own;
				const r = note.getBoundingClientRect();
				const edge = Math.min(8, r.width / 3);
				mode = e.clientX > r.right - edge ? 'end' : e.clientX < r.left + edge ? 'start' : 'move';
				onaudition?.(pitch);
			},
			move(dx, dy, e) {
				x += dx;
				y += dy;
				if (mode === 'pick') return;
				if (mode === 'box') {
					const now = at(e);
					box = {
						from: Math.min(start.beat, now.beat),
						to: Math.max(start.beat, now.beat),
						low: Math.min(start.pitch, now.pitch),
						high: Math.max(start.pitch, now.pitch)
					};
					picked = [...new Set([...before, ...notesIn(from, box)])].sort((a, b) => a - b);
					return;
				}
				if (mode !== 'move') {
					draft = stretch(from, own, mode, x / scale, how);
					return;
				}
				const semitones = -Math.round(y / rowHeight);
				draft = move(from, own, { beats: dragged(from[held], x / scale, grid), semitones }, how);
				if (from[held].pitch + semitones === pitch) return;
				pitch = from[held].pitch + semitones;
				onaudition?.(pitch);
			},
			end(moved) {
				box = null;
				if (draft) return commit(draft);
				if (moved) return;
				if (mode === 'box') picked = before;
				else if (mode !== 'pick') picked = [held];
			}
		};
	}

	function seek(e: PointerEvent) {
		if (e.button === 0) onseek?.(Math.max(0, Math.min(beats, at(e).beat)));
	}

	// ---------------------------------------------------------------------------- the keyboard

	function keys(e: KeyboardEvent) {
		if (disabled || draft) return;
		const step = grid || 0.25;
		const side = { ArrowLeft: -1, ArrowRight: 1 }[e.key] as 1 | -1 | undefined;
		const up = { ArrowUp: 1, ArrowDown: -1 }[e.key];
		const letter = e.key.toLowerCase();
		const mods = e.metaKey || e.ctrlKey;
		if (mods && letter !== 'a') return;
		if (mods) {
			picked = notes.map((_, i) => i);
			said = t('note.several', { count: notes.length });
		} else if (up) act.pitch(up * (e.shiftKey ? 12 : 1));
		else if (side && e.altKey && e.shiftKey) act.length(side * step);
		else if (side && e.altKey) act.time(side * step);
		else if (side) {
			const next = neighbour(notes, chosen, side);
			if (next < 0) return;
			picked = e.shiftKey ? [...new Set([...chosen, next])].sort((a, b) => a - b) : [next];
			onaudition?.(notes[next].pitch);
			void tick().then(() => {
				field.querySelector<HTMLElement>(`[data-i="${next}"]`)?.focus();
			});
		} else if (e.key === 'Delete' || e.key === 'Backspace') act.remove();
		else if (e.key === 'Escape' && chosen.length) picked = [];
		else if (letter === 'n') act.add();
		else if (letter === 's') act.split();
		else if (letter === 'j') act.join();
		else return;
		e.preventDefault();
		e.stopPropagation();
	}

	const none = $derived(chosen.length ? null : t('tool.pickFirst'));
	const gridLabel = (g: Grid) =>
		g === 1 ? '1' : g === 0.5 ? '1/2' : g === 0.25 ? '1/4' : t('tool.noGrid');
</script>

{#snippet joinIcon()}
	<svg class="join" viewBox="0 0 20 20" width="18" height="18" aria-hidden="true">
		<path d="M2.5 10h5M17.5 10h-5M5.3 7.3 8 10l-2.7 2.7M14.7 7.3 12 10l2.7 2.7M10 4v12" />
	</svg>
{/snippet}

<div class={['piano-roll', { disabled, guide }]}>
	<div class="tools">
		{@render tools?.()}
		<span class="group">
			<IconButton icon="plus" label={t('tool.add')} shortcut="n" {disabled} onclick={act.add} />
			<IconButton
				icon="scissors"
				label={t('tool.split')}
				shortcut="s"
				why={none}
				{disabled}
				onclick={act.split}
			/>
			<IconButton label={t('tool.join')} shortcut="j" why={none} {disabled} onclick={act.join}>
				{@render joinIcon()}
			</IconButton>
			<IconButton
				icon="trash"
				label={t('tool.delete')}
				shortcut="backspace"
				why={none}
				{disabled}
				onclick={act.remove}
			/>
		</span>
		<span class="group">
			<span class="word" aria-hidden="true">{t('tool.octave')}</span>
			<IconButton
				icon="down"
				label={chosen.length ? t('tool.down') : t('tool.downAll')}
				{disabled}
				onclick={() => act.pitch(-12)}
			/>
			<IconButton
				icon="up"
				label={chosen.length ? t('tool.up') : t('tool.upAll')}
				{disabled}
				onclick={() => act.pitch(12)}
			/>
		</span>
		<IconButton
			icon="snap"
			label={t('tool.toGrid')}
			disabled={disabled || !notes.length}
			onclick={act.grid}
		/>
		<!-- always as wide, or the notes would jump away under the pointer -->
		<span class="in-key">
			{#if off}
				<button
					type="button"
					class="small"
					{disabled}
					title={t('tool.toKeyNote', { key })}
					onclick={act.key}
				>
					{t('tool.toKey', { key, count: off })}
				</button>
			{:else if notes.length}
				<span class="word fine"><Icon name="check" size={14} />{t('tool.inKey', { key })}</span>
			{/if}
		</span>
		<span class="view">
			<span class="word" aria-hidden="true">{t('tool.grid')}</span>
			<Segmented
				label={t('tool.gridLabel')}
				size="s"
				bind:value={grid}
				options={GRIDS.map((g) => ({ value: g, label: gridLabel(g) }))}
			/>
			<IconButton
				icon="zoom-out"
				label={t('tool.zoomOut')}
				disabled={zoom <= 1}
				onclick={() => zoomBy(1 / 1.5)}
			/>
			<IconButton
				icon="zoom-in"
				label={t('tool.zoomIn')}
				disabled={scale >= 240}
				onclick={() => zoomBy(1.5)}
			/>
			<Popover label={t('help.title')} align="end">
				{#snippet trigger(props)}
					<IconButton icon="info" label={t('help.title')} {...props} />
				{/snippet}
				<div class="help">
					<h3>{t('help.pointer')}</h3>
					<dl>
						<dt>{t('help.drag')}</dt>
						<dd>{t('help.dragDo')}</dd>
						<dt>{t('help.edge')}</dt>
						<dd>{t('help.edgeDo')}</dd>
						<dt>{t('help.double')}</dt>
						<dd>{t('help.doubleDo')}</dd>
						<dt>{t('help.box')}</dt>
						<dd>{t('help.boxDo')}</dd>
					</dl>
					<h3>{t('help.keyboard')}</h3>
					<dl>
						<dt><kbd>←</kbd> <kbd>→</kbd></dt>
						<dd>{t('help.next')}</dd>
						<dt><kbd>↑</kbd> <kbd>↓</kbd></dt>
						<dd>{t('help.pitch')}</dd>
						<dt><kbd>Alt</kbd> <kbd>←</kbd> <kbd>→</kbd></dt>
						<dd>{t('help.time')}</dd>
						<dt><kbd>Alt</kbd> <kbd>Shift</kbd> <kbd>←</kbd> <kbd>→</kbd></dt>
						<dd>{t('help.length')}</dd>
						<dt><kbd>N</kbd></dt>
						<dd>{t('tool.add')}</dd>
						<dt><kbd>S</kbd> <kbd>J</kbd></dt>
						<dd>{t('help.splitJoin')}</dd>
					</dl>
				</div>
			</Popover>
		</span>
	</div>

	<div
		class="scroller"
		bind:this={scroller}
		onscroll={() => (left = scroller.scrollLeft)}
		style:--keys="{KEYS}px"
		{@attach measured}
	>
		<div class="sheet" style:width="{KEYS + width}px">
			<div class="ruler" style:height="{RULER}px">
				<span class="corner"></span>
				<!-- the pointer's way to a place; with the keyboard the transport has it -->
				<div class="bars" role="presentation" onpointerdown={seek}>
					{#each bars as b, i (b)}
						<span class="measure" style:left="{b * scale}px">{firstBar + i}</span>
					{/each}
					{#each placed as c (c.start)}
						<span
							class="chord"
							style:left="{c.start * scale}px"
							style:max-width="{c.beats * scale - 4}px"
						>
							{prettyChord(c.chord)}
						</span>
					{/each}
				</div>
			</div>
			<div class="body" style:height="{count * rowHeight}px">
				<div class="keys" aria-hidden="true">
					{#each pitches as p (p)}
						<span class={{ black: isBlack(p) }} style:height="{rowHeight}px">
							{#if name(p).startsWith(tonic) && name(p).length === tonic.length + 1}{name(p)}{/if}
						</span>
					{/each}
				</div>
				<div
					class="field"
					bind:this={field}
					style:width="{width}px"
					style:--beat="{(scale * 4) / meter.unit}px"
					style:--bar="{scale * bar}px"
					style:--cell="{Math.max(scale * (grid || 1), 6)}px"
					role="listbox"
					aria-label={label}
					aria-multiselectable="true"
					aria-disabled={disabled}
					tabindex={all.length ? -1 : 0}
					data-own-keys
					onkeydown={keys}
					ondblclick={(e) => {
						if (disabled || (e.target as Element).closest('[data-i]')) return;
						const next = add(notes, at(e), how);
						commit(next);
						hear(next);
					}}
					{@attach dragging(handlers)}
				>
					{#each pitches as p (p)}
						<i
							class={['row', { out: !isIn(p) }]}
							style:top="{top(p)}px"
							style:height="{rowHeight}px"
						></i>
					{/each}
					<i class="lines"></i>
					{#if span.from > 0}<i class="outside" style:width="{span.from * scale}px"></i>{/if}
					{#if span.to < beats}
						<i class="outside" style:left="{span.to * scale}px" style:right="0"></i>
					{/if}
					{#each all as n, i (i)}
						<div
							class={['note', { chosen: chosen.includes(i), stray: !isIn(n.pitch) }]}
							data-i={i}
							role="option"
							aria-selected={chosen.includes(i)}
							aria-label={place(n)}
							tabindex={i === (chosen[0] ?? 0) ? 0 : -1}
							style:left="{n.start * scale}px"
							style:top="{top(n.pitch)}px"
							style:width="{Math.max(4, n.length * scale - 1)}px"
							style:height="{rowHeight - 1}px"
							onfocus={() => {
								if (!chosen.length) picked = [i];
							}}
						>
							{#if n.length * scale > 34 && rowHeight >= 14}<span>{name(n.pitch)}</span>{/if}
						</div>
					{/each}
					{#if box}
						<i
							class="box"
							style:left="{box.from * scale}px"
							style:width="{(box.to - box.from) * scale}px"
							style:top="{top(box.high)}px"
							style:height="{(box.high - box.low + 1) * rowHeight}px"
						></i>
					{/if}
				</div>
			</div>
			{#if wave}
				<div class="wave" style:height="{bottom}px">
					<span class="corner"></span>
					<div class="sound" style:width="{width}px" role="presentation" onpointerdown={seek}>
						{#if seen}
							<div style:left="{seen.offset}px" style:width="{seen.width}px">
								<Waveform
									peaks={wave.peaks}
									from={wave.from + ((wave.to - wave.from) * seen.offset) / width}
									to={wave.from + ((wave.to - wave.from) * (seen.offset + seen.width)) / width}
								/>
							</div>
						{/if}
					</div>
				</div>
			{/if}
			{#if running && beat}<i class="head" hidden {@attach playing}></i>{/if}
		</div>
	</div>
	<span class="sr-only" role="status">{said}</span>
</div>

<style>
	.piano-roll {
		display: flex;
		flex-direction: column;
		min-height: 0;
		height: 100%;
	}
	.tools {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 6px 12px;
		padding: 8px 10px 8px 14px;
	}
	.group {
		display: inline-flex;
		align-items: center;
		gap: 2px;
	}
	.view {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		margin-left: auto;
	}
	.view .word {
		margin-right: 5px;
	}
	.view > :global(.row) {
		margin-right: 8px;
	}
	.in-key {
		min-width: 142px;
	}
	.word {
		font-size: 0.76rem;
		color: var(--faint);
		white-space: nowrap;
	}
	.fine {
		display: inline-flex;
		align-items: center;
		gap: 6px;
	}
	.tools .small {
		height: 30px;
		padding-block: 0;
	}
	.join {
		fill: none;
		stroke: currentColor;
		stroke-width: 1.5;
		stroke-linecap: round;
		stroke-linejoin: round;
	}
	.scroller {
		position: relative;
		flex: 1;
		min-height: 200px;
		overflow: auto;
		border-top: 1px solid var(--line);
		background: var(--well);
		scrollbar-width: thin;
		scrollbar-color: var(--line-2) transparent;
	}
	.sheet {
		position: relative;
		min-width: 100%;
	}
	.ruler,
	.wave {
		position: sticky;
		z-index: 3;
		display: flex;
		background: var(--bg-2);
	}
	.ruler {
		top: 0;
		border-bottom: 1px solid var(--line);
	}
	.wave {
		bottom: 0;
		border-top: 1px solid var(--line);
	}
	.corner,
	.keys {
		position: sticky;
		left: 0;
		z-index: 2;
		flex: none;
		width: var(--keys);
		border-right: 1px solid var(--line-2);
		background: var(--bg-2);
	}
	.bars,
	.sound {
		position: relative;
		flex: 1;
		overflow: hidden;
		cursor: text;
	}
	.measure,
	.chord {
		position: absolute;
		padding-left: 6px;
		font-family: var(--mono);
		white-space: nowrap;
	}
	.measure {
		top: 0;
		height: 100%;
		padding-top: 5px;
		border-left: 1px solid var(--line-2);
		font-size: 0.68rem;
		line-height: 1;
		color: var(--faint);
	}
	.chord {
		top: 18px;
		overflow: hidden;
		font-size: 0.82rem;
		line-height: 1.3;
		color: var(--text);
	}
	.sound > div {
		position: absolute;
		top: 5px;
		bottom: 5px;
		color: var(--stem);
	}
	.body {
		position: relative;
		display: flex;
	}
	.keys span {
		display: flex;
		align-items: center;
		justify-content: flex-end;
		padding-right: 6px;
		border-bottom: 1px solid #1d1d22;
		background: #d9d8d2;
		box-shadow: inset 24px 0 0 #d9d8d2;
		font-family: var(--mono);
		font-size: 0.66rem;
		line-height: 1;
		color: #1b1a17;
	}
	.keys .black {
		background: linear-gradient(90deg, #1b1b20 62%, #d9d8d2 62%);
		box-shadow: none;
		border-bottom-color: transparent;
	}
	.field {
		position: relative;
		flex: none;
		touch-action: none;
		cursor: crosshair;
	}
	.field:focus-visible {
		outline-offset: -2px;
	}
	.row {
		position: absolute;
		left: 0;
		right: 0;
		border-bottom: 1px solid #17171b;
		background: #121216;
		pointer-events: none;
	}
	.row.out {
		background: #0a0a0c;
	}
	.lines {
		position: absolute;
		inset: 0;
		pointer-events: none;
		background:
			repeating-linear-gradient(90deg, #3a3a44 0 1px, transparent 1px var(--bar)),
			repeating-linear-gradient(90deg, #26262d 0 1px, transparent 1px var(--beat)),
			repeating-linear-gradient(90deg, #1b1b20 0 1px, transparent 1px var(--cell));
	}
	.outside {
		position: absolute;
		top: 0;
		bottom: 0;
		background: rgba(5, 5, 6, 0.72);
		pointer-events: none;
	}
	.note {
		position: absolute;
		/* what sticks to the edges covers them */
		scroll-margin: 46px 20px 60px 60px;
		display: flex;
		align-items: center;
		padding: 0 5px;
		overflow: hidden;
		border-radius: 4px;
		background: var(--stem, var(--text));
		font-family: var(--mono);
		font-size: 0.68rem;
		font-weight: 600;
		line-height: 1;
		color: #0b0b0d;
		cursor: grab;
		user-select: none;
	}
	.note::before,
	.note::after {
		content: '';
		position: absolute;
		top: 0;
		bottom: 0;
		width: min(8px, 33%);
		cursor: ew-resize;
	}
	.note::before {
		left: 0;
	}
	.note::after {
		right: 0;
	}
	.guide .note {
		opacity: 0.62;
	}
	/* outside the key: hollow, so that it is told without a colour of its own */
	.note.stray {
		background: var(--stem-fill-2, var(--panel-3));
		box-shadow: inset 0 0 0 1.5px var(--stem, var(--text));
		color: var(--stem-text, var(--text));
	}
	.note.chosen {
		outline: 2px solid var(--signal);
		outline-offset: 0;
		z-index: 1;
	}
	.note:focus-visible {
		outline: 2px solid var(--signal);
		outline-offset: 2px;
		z-index: 2;
	}
	.box {
		position: absolute;
		z-index: 2;
		border: 1px solid var(--signal);
		background: var(--signal-soft);
		pointer-events: none;
	}
	.head {
		position: absolute;
		z-index: 4;
		top: 0;
		bottom: 0;
		left: var(--keys);
		width: 1.5px;
		background: var(--signal);
		pointer-events: none;
	}
	.disabled .field {
		cursor: default;
	}
	.help {
		width: 330px;
		font-size: 0.8rem;
	}
	.help h3 {
		margin-bottom: 8px;
	}
	.help dl {
		display: grid;
		grid-template-columns: auto 1fr;
		gap: 6px 14px;
		margin: 0;
	}
	.help dl + h3 {
		margin-top: 16px;
	}
	.help dt {
		color: var(--text);
	}
	.help dd {
		margin: 0;
		color: var(--muted);
	}
	kbd {
		padding: 1px 5px;
		border: 1px solid var(--line-2);
		border-radius: 5px;
		font-family: var(--mono);
		font-size: 0.72rem;
	}
</style>
