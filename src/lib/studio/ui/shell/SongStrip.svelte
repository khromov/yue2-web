<!--
	The song from left to right, the same above every tab: each section as long as it is, with what is
	in it and what is happening to it. A press selects, a drag selects several, the handle moves one;
	the ruler above says where the song stands. What is selected here is what "make" is about.
-->
<script lang="ts">
	import { commonTexts } from '../../i18n/common';
	import { shellTexts } from '../../i18n/shell';
	import { removeSection } from '../../make/sections';
	import { ownBehind } from '../../make/stale';
	import { beatsPerBar, SECTION_KINDS, type Clip, type Take } from '../../model';
	import { studio } from '../../state/studio.svelte';
	import { refusalText, staleText } from '../../state/texts';
	import { waveOf } from '../../state/waves.svelte';
	import Hatch from '../kit/Hatch.svelte';
	import IconButton from '../kit/IconButton.svelte';
	import Icon from '../kit/Icon.svelte';
	import { underPointer } from '../kit/popover';
	import Menu from '../kit/Menu.svelte';
	import type { MenuEntry } from '../kit/menu';
	import { toasts } from '../kit/toast-list.svelte';
	import Waveform from '../kit/Waveform.svelte';
	import { goTo, isRecording, playFrom, say } from './frame.svelte';
	import { downloadOf } from '../shared/jobs';
	import { placeName, sectionName, trackNames } from '../shared/names';
	import { firstThatFits, sectionForms } from '../kit/section-names';
	import { textWidth } from '../kit/text-width.svelte';
	import { undoAction } from './news.svelte';
	import { beatAtX, blockAt, dropIndex, dropX, planStrip, shareOf, xOfBeat } from './strip';

	const { t } = shellTexts;
	const { edits, queue, transport, view, waves } = studio;

	/** Px a bar needs to have a tick of its own on the ruler. */
	const TICK = 5;
	/** About a letter of a name, px: the count gives way to the name. */
	const LETTER = 7.4;
	/** As .name has it: 0.76rem. */
	const NAME_FONT = '600 12.16px Geist';
	/** Px on both sides of a name, less where there is little room; and what a figure takes beside it. */
	const NAME_EDGES = 14;
	const NARROW = 60;
	const NARROW_EDGES = 8;
	const FIGURE = 36;
	/** Px a section needs to say more than its name. */
	const ROOMY = 118;

	const project = $derived(studio.project);
	const sections = $derived(project.sections);
	const barBeats = $derived(beatsPerBar(project.meter));

	let width = $state(0);
	const plan = $derived(planStrip(studio.starts, width));
	const bars = $derived(sections.reduce((sum, s) => sum + s.bars, 0));

	let inner: HTMLElement | undefined = $state();
	let list: HTMLElement | undefined = $state();
	const xOf = (e: PointerEvent) => e.clientX - (inner?.getBoundingClientRect().left ?? 0);

	// ------------------------------------------------------------------------ what is in them

	/** The band where it plays, else whatever does: for an outline of the section. */
	function outline(sectionId: string) {
		const playing = project.tracks.flatMap((track) =>
			track.mute
				? []
				: track.clips.flatMap((clip): { clip: Clip; take: Take }[] => {
						const take = clip.takes.find((x) => x.id === clip.active);
						return take && clip.sectionId === sectionId ? [{ clip, take }] : [];
					})
		);
		const band = playing.find((x) => x.take.origin.type === 'split');
		const { clip, take } = band ?? playing.find((x) => x.take.assetId) ?? {};
		const wave = clip && take && waveOf(project, clip, take);
		if (!wave) return null;
		const origin = take.origin;
		const song =
			origin.type === 'split' ? project.songs.find((s) => s.id === origin.songId) : undefined;
		return { ...wave, assetId: song?.assetId ?? wave.assetId };
	}

	const parts = $derived(
		sections.map((s, i) => {
			const state = studio.sectionStates[i];
			const job = queue.jobFor({ sectionId: s.id });
			let lit = 0;
			let front = false;
			if (job?.status === 'running') {
				// one bar over all the sections it is for
				const own = sections.flatMap((x, k) => (job.sectionIds.includes(x.id) ? [k] : []));
				const shares = shareOf(
					own.map((k) => plan.blocks[k]),
					job.progress.overall
				);
				lit = shares[own.indexOf(i)] ?? 0;
				// a download counts by itself, and says so where jobs are listed: nothing is worked on here yet
				front = !downloadOf(job) && own[shares.findIndex((x) => x < 1)] === i;
			}
			return {
				id: s.id,
				index: i,
				name: sectionName(sections, i),
				bars: s.bars,
				silent: state?.silent ?? true,
				/** 0..1 of it that something plays in. */
				full: state ? 1 - state.open / (s.bars * barBeats) : 0,
				reasons: state?.reasons ?? [],
				job,
				lit,
				/** The figure stands where the work has come to, once. */
				front,
				percent: Math.floor((job?.progress.overall ?? 0) * 100),
				wave: outline(s.id)
			};
		})
	);
	type Part = (typeof parts)[number];

	const forms = $derived(sectionForms(sections));
	/** As much of a section's name as there is room for: its number always is. */
	function nameIn(i: number, width: number, working: boolean) {
		const edges = width < NARROW ? NARROW_EDGES : NAME_EDGES;
		const room = width - edges - (working ? FIGURE : 0);
		return firstThatFits(forms[i], room, (text) => textWidth(text, NAME_FONT));
	}

	/** What it is behind with; where only stems of the person's own choice are, which. */
	function staleWords({ index, reasons }: Part): string {
		if (!reasons.length) return '';
		const what = reasons.map(staleText).join(', ');
		const names = trackNames(studio.project.tracks);
		const own = ownBehind(studio.project, index).map((x) => names[x.id]);
		return own.length
			? t('strip.staleStems', { stems: own.join(', '), what })
			: t('strip.stale', { what });
	}

	const spoken = (p: Part): string =>
		[
			p.name,
			commonTexts.t('bars', { count: p.bars }),
			p.job
				? p.job.status === 'running'
					? t('strip.making', { percent: p.percent })
					: t('strip.waiting')
				: '',
			p.silent ? t('strip.silent') : p.full < 0.999 ? t('strip.open') : '',
			staleWords(p)
		]
			.filter(Boolean)
			.join(', ');

	// ------------------------------------------------------------------------ selecting

	/** Where the arrows left off; Tab goes there, or into what was selected since. */
	let at = $state(0);
	const stop = $derived.by(() => {
		const { first, last } = view.run ?? { first: 0, last: sections.length - 1 };
		return Math.max(first, Math.min(last, at));
	});

	/** A press, and where it is dragged to: the sections from one to the other. */
	let sweeping: string | null = null;
	/** The one being moved, where it would go, and how far the pointer has it. */
	let moving = $state<{ id: string; from: number; to: number; by: number; x: number } | null>(null);

	function press(e: PointerEvent, i: number) {
		if (e.button !== 0) return;
		at = i;
		view.selectSection(sections[i].id, { extend: e.shiftKey });
		sweeping = e.shiftKey ? null : sections[i].id;
		(e.currentTarget as Element).setPointerCapture(e.pointerId);
	}
	function sweep(e: PointerEvent) {
		if (sweeping === null) return;
		const to = sections[blockAt(plan, xOf(e))];
		if (to && !(view.sectionIds.length === 1 && view.isSelected(to.id)))
			view.selectSection(to.id, { extend: true });
	}

	function grip(e: PointerEvent, i: number) {
		if (e.button !== 0) return;
		e.stopPropagation();
		at = i;
		view.selectSection(sections[i].id);
		moving = { id: sections[i].id, from: i, to: i, by: 0, x: e.clientX };
		(e.currentTarget as Element).setPointerCapture(e.pointerId);
	}
	function drag(e: PointerEvent) {
		if (!moving) return;
		const by = e.clientX - moving.x;
		const own = plan.blocks[moving.from];
		moving = { ...moving, by, to: dropIndex(plan, moving.from, own.left + own.width / 2 + by) };
	}
	function drop() {
		if (!moving) return;
		const { id, from, to } = moving;
		moving = null;
		if (to !== from) move(id, to);
	}

	function move(id: string, to: number) {
		const i = sections.findIndex((s) => s.id === id);
		const place = Math.max(0, Math.min(sections.length - 1, to));
		if (i < 0 || place === i || !edits.moveSection(id, place)) return;
		edits.end();
		at = place;
		const count = sections.length;
		say(t('section.moved', { name: sectionName(sections, place), place: place + 1, count }));
	}

	function go(i: number, extend = false) {
		const to = Math.max(0, Math.min(sections.length - 1, i));
		if (!sections[to]) return;
		at = to;
		view.selectSection(sections[to].id, { extend });
		list?.querySelectorAll<HTMLElement>('[role="option"]')[to]?.focus();
	}

	function key(e: KeyboardEvent) {
		const step = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
		if (e.metaKey || e.ctrlKey) return;
		if (step && e.altKey) {
			move(sections[stop].id, stop + step);
			// the order changed under it: the focus stays with the section
			requestAnimationFrame(() => go(at));
		} else if (step) go(stop + step, e.shiftKey);
		else if (e.key === 'Home') go(0, e.shiftKey);
		else if (e.key === 'End') go(sections.length - 1, e.shiftKey);
		else if (e.key === 'Enter') playFrom(sections[stop].id);
		else if (e.key === 'Delete' || e.key === 'Backspace') remove();
		else return;
		e.preventDefault();
	}

	// ------------------------------------------------------------------------ what to do with them

	function remove() {
		const ids = [...view.sectionIds];
		if (!ids.length || !studio.canEdit) return;
		const name = placeName(sections, ids);
		const count = ids.length;
		const first = view.run?.first ?? 0;
		// all of them in one step to undo
		studio.edit('section.remove', (p) => ids.reduce(removeSection, p));
		at = Math.max(0, Math.min(first, sections.length - 1));
		toasts.show({
			text: () =>
				count === 1 ? t('section.deleted', { name }) : t('section.deletedMany', { count }),
			action: undoAction(),
			key: 'section'
		});
		if (sections.length) requestAnimationFrame(() => go(at));
	}

	/** The bar of the selected section the song stands at, for cutting it there; 0: nowhere in it. */
	const cutAt = $derived.by(() => {
		const { run } = view;
		if (!run || run.first !== run.last) return 0;
		const bar = Math.round((transport.at - studio.starts[run.first]) / barBeats);
		return bar > 0 && bar < sections[run.first].bars ? bar : 0;
	});

	const chosen: MenuEntry[] = $derived.by(() => {
		const { run } = view;
		if (!run) return [];
		const own = sections[run.first];
		const one = run.first === run.last;
		const refused = queue.whyNot(queue.sectionsOrder(run)!);
		const silent = parts.slice(run.first, run.last + 1).every((p) => p.silent);
		const off = !studio.canEdit;
		return [
			{ heading: placeName(sections, view.sectionIds) },
			{
				label: t('section.play'),
				icon: 'play',
				onselect: () => playFrom(own.id)
			},
			{ label: t('section.loop'), icon: 'loop', onselect: () => transport.loopOver(run) },
			{
				label: t(silent ? 'section.make' : 'section.again'),
				icon: 'make',
				note: refused ? refusalText(refused) : undefined,
				disabled: refused !== null,
				onselect: () => void queue.makeSections(run)
			},
			null,
			...(one
				? [
						{
							label: commonTexts.t('duplicate'),
							icon: 'copy' as const,
							disabled: off,
							onselect: () => {
								const id = edits.copySection(own.id);
								if (id) view.selectSection(id);
							}
						},
						{
							label: t('section.split'),
							icon: 'scissors' as const,
							note: cutAt ? undefined : t('section.splitNote'),
							disabled: off || !cutAt,
							onselect: () => void edits.splitSection(own.id, cutAt)
						},
						{
							label: t('section.earlier'),
							icon: 'previous' as const,
							shortcut: 'alt+arrowleft',
							disabled: off || run.first === 0,
							onselect: () => move(own.id, run.first - 1)
						},
						{
							label: t('section.later'),
							icon: 'next' as const,
							shortcut: 'alt+arrowright',
							disabled: off || run.last === sections.length - 1,
							onselect: () => move(own.id, run.first + 1)
						}
					]
				: []),
			{
				label: commonTexts.t('delete'),
				icon: 'trash',
				shortcut: 'backspace',
				danger: true,
				disabled: off,
				onselect: remove
			}
		];
	});

	const kinds: MenuEntry[] = $derived(
		SECTION_KINDS.map((kind) => ({
			label: commonTexts.t(`section.${kind}`),
			onselect: () => {
				// behind what is selected, else at the end
				const id = edits.addSection(kind, 8, view.run ? view.run.last + 1 : undefined);
				if (id) view.selectSection(id);
			}
		}))
	);

	let adding = $state(false);
	let more = $state(false);
	let pointer = $state<{ x: number; y: number } | null>(null);
	let atPointer = $state(false);

	// ------------------------------------------------------------------------ where it stands

	let scrubbing = false;
	function scrub(e: PointerEvent) {
		goTo(Math.min(beatAtX(plan, xOf(e)), Math.max(0, transport.beats - 1e-3)));
	}
	const barAt = $derived(Math.floor(transport.at / barBeats + 1e-6));
	const sectionNow = $derived(sections.findIndex((s) => s.id === transport.sectionId));
	const recording = $derived(isRecording());
	const range = $derived(transport.loopRange);

	// a song longer than the window: what is selected or heard is brought into it
	const inView = $derived(transport.playing ? sectionNow : (view.run?.first ?? -1));
	function follow(scroller: HTMLElement) {
		const b = plan.blocks[inView];
		// 0: not measured yet
		if (!b || !width || plan.width <= width + 1) return;
		const { scrollLeft } = scroller;
		if (b.left < scrollLeft || b.left + b.width > scrollLeft + width)
			scroller.scrollTo({ left: Math.max(0, b.left - width / 4), behavior: 'smooth' });
	}

	function rulerKey(e: KeyboardEvent) {
		const step = {
			ArrowLeft: -1,
			ArrowDown: -1,
			ArrowRight: 1,
			ArrowUp: 1,
			PageDown: -4,
			PageUp: 4
		}[e.key];
		if (e.metaKey || e.ctrlKey || e.altKey) return;
		if (step) goTo(Math.max(0, Math.min(bars - 1, barAt + step)) * barBeats);
		else if (e.key === 'Home') goTo(0);
		else if (e.key === 'End') goTo(Math.max(0, bars - 1) * barBeats);
		else return;
		e.preventDefault();
	}
</script>

<section class="strip" aria-label={t('strip.label')}>
	<button
		type="button"
		class={['whole', { on: !view.run }]}
		aria-pressed={!view.run}
		title={t('strip.wholeNote')}
		onclick={() => view.selectRun(null)}
	>
		{t('strip.whole')}
	</button>

	<div
		class={['scroll', { long: plan.width > width + 1 }]}
		bind:clientWidth={width}
		{@attach follow}
	>
		{#if sections.length}
			<div class="inner" bind:this={inner} style:width={`${plan.width}px`}>
				<div
					class="ruler"
					role="slider"
					tabindex="0"
					aria-label={t('strip.position')}
					aria-valuemin={1}
					aria-valuemax={bars}
					aria-valuenow={barAt + 1}
					aria-valuetext={t('strip.at', { bar: barAt + 1, section: parts[sectionNow]?.name ?? '' })}
					onkeydown={rulerKey}
					onpointerdown={(e) => {
						if (e.button !== 0) return;
						scrubbing = true;
						e.currentTarget.setPointerCapture(e.pointerId);
						scrub(e);
					}}
					onpointermove={(e) => scrubbing && scrub(e)}
					onpointerup={() => (scrubbing = false)}
					onpointercancel={() => (scrubbing = false)}
				>
					{#each plan.blocks as b, i (sections[i].id)}
						{@const tick = b.width / sections[i].bars}
						<span
							class={['bars', { ticks: tick >= TICK }]}
							style:left={`${b.left}px`}
							style:width={`${b.width}px`}
							style:--tick-width={`${tick}px`}
						>
							<b>{b.from / barBeats + 1}</b>
						</span>
					{/each}
					{#if range}
						<span
							class="range"
							style:left={`${xOfBeat(plan, range.from)}px`}
							style:width={`${xOfBeat(plan, range.to) - xOfBeat(plan, range.from)}px`}
						></span>
					{/if}
				</div>

				<div
					class={['blocks', { busy: moving }]}
					bind:this={list}
					role="listbox"
					tabindex="-1"
					aria-label={t('strip.label')}
					aria-multiselectable="true"
					aria-orientation="horizontal"
					onkeydown={key}
				>
					{#each parts as p, i (p.id)}
						{@const b = plan.blocks[i]}
						<div
							class={[
								'block',
								{
									chosen: view.isSelected(p.id),
									silent: p.silent,
									now: transport.playing && i === sectionNow,
									held: moving?.id === p.id
								}
							]}
							role="option"
							aria-selected={view.isSelected(p.id)}
							aria-label={spoken(p)}
							title={spoken(p)}
							tabindex={i === stop ? 0 : -1}
							style:left={`${b.left}px`}
							style:width={`${b.width}px`}
							style:translate={moving?.id === p.id ? `${moving.by}px 0` : undefined}
							onpointerdown={(e) => press(e, i)}
							onpointermove={sweep}
							onpointerup={() => (sweeping = null)}
							onpointercancel={() => (sweeping = null)}
							ondblclick={() => playFrom(p.id)}
							oncontextmenu={underPointer((at) => {
								if (!view.isSelected(p.id)) view.selectSection(p.id);
								pointer = at;
								atPointer = true;
							})}
						>
							{#if !p.silent}
								<span class="ground" style:width={`${p.full * 100}%`}>
									{#if p.reasons.length}
										<Hatch label={b.width >= ROOMY && !p.job ? t('strip.outOfDate') : undefined} />
									{/if}
									{#if p.wave}
										<Waveform peaks={waves.of(p.wave.assetId)} from={p.wave.from} to={p.wave.to} />
									{/if}
								</span>
							{/if}
							<span class={['name', { narrow: b.width < NARROW }]}>
								{nameIn(i, b.width, p.front)}
							</span>
							{#if p.job}
								<span class="track"><i style:width={`${p.lit * 100}%`}></i></span>
							{/if}
							{#if p.front}
								<span class="count working">{t('job.percent', { percent: p.percent })}</span>
							{:else if p.job?.status === 'waiting' && b.width >= ROOMY}
								<span class="count words">{t('strip.inLine')}</span>
							{:else if b.width >= p.name.length * LETTER + 34}
								<span class="count">{p.bars}</span>
							{/if}
							{#if studio.canEdit && sections.length > 1 && b.width >= 74}
								<!-- for the pointer; Alt and the arrows do it for the keyboard -->
								<!-- svelte-ignore a11y_no_static_element_interactions -->
								<span
									class="grip"
									title={t('strip.drag')}
									onpointerdown={(e) => grip(e, i)}
									onpointermove={drag}
									onpointerup={drop}
									onpointercancel={() => (moving = null)}
								>
									<Icon name="drag" size={16} />
								</span>
							{/if}
						</div>
					{/each}
					{#if moving && moving.to !== moving.from}
						<span class="gap" style:left={`${dropX(plan, moving.from, moving.to)}px`}></span>
					{/if}
				</div>

				<span
					class={['playhead', { recording }]}
					style:translate={`${xOfBeat(plan, transport.at)}px 0`}
					aria-hidden="true"
				></span>
			</div>
		{:else}
			<p class="none">{t('strip.none')}</p>
		{/if}
	</div>

	<div class="more">
		<Menu label={t('strip.add')} entries={kinds} bind:open={adding} align="end">
			{#snippet trigger(props)}
				<IconButton
					{...props}
					icon="plus"
					label={t('strip.add')}
					why={!studio.canEdit && t('saved.look')}
				/>
			{/snippet}
		</Menu>
		<Menu label={t('strip.more')} entries={chosen} bind:open={more} align="end">
			{#snippet trigger(props)}
				<IconButton
					{...props}
					icon="more"
					label={t('strip.more')}
					why={!view.run && t('strip.pickFirst')}
				/>
			{/snippet}
		</Menu>
		<Menu label={t('strip.more')} entries={chosen} bind:open={atPointer} at={pointer} />
	</div>
</section>

<style>
	.strip {
		display: flex;
		align-items: stretch;
		gap: 10px;
		padding: 0 12px;
		border-bottom: 1px solid var(--line);
		background: var(--bg);
		user-select: none;
		-webkit-user-select: none;
	}
	.whole {
		align-self: flex-end;
		height: 42px;
		margin-bottom: 9px;
		padding: 0 11px;
		border-color: var(--line-2);
		border-radius: 7px;
		background: transparent;
		box-shadow: none;
		font-size: 0.76rem;
		line-height: 1.2;
		color: var(--muted);
		white-space: nowrap;
	}
	.whole:hover:not(:disabled) {
		border-color: #4a4a55;
		background: var(--panel);
		color: var(--text);
	}
	.whole.on,
	.whole.on:hover:not(:disabled) {
		border-color: var(--signal);
		background: transparent;
		color: var(--text);
	}
	.scroll {
		flex: 1;
		min-width: 0;
		overflow-x: auto;
		overflow-y: hidden;
		scrollbar-width: none;
	}
	.long {
		scrollbar-width: thin;
		scrollbar-color: var(--line-2) transparent;
	}
	.inner {
		position: relative;
		height: 72px;
	}
	.none {
		display: grid;
		align-items: center;
		height: 63px;
		padding-top: 21px;
		font-size: 0.86rem;
		color: var(--muted);
	}

	/* where it stands */
	.ruler {
		position: relative;
		height: 21px;
		cursor: ew-resize;
		touch-action: none;
	}
	.ruler:focus-visible {
		outline-offset: -2px;
		border-radius: 5px;
	}
	.bars {
		position: absolute;
		inset: 0 auto 0 0;
		overflow: hidden;
	}
	.bars::after {
		content: '';
		position: absolute;
		inset: auto 0 0;
		height: 4px;
		border-left: 1px solid var(--tick);
	}
	.bars.ticks::after {
		border: 0;
		background: repeating-linear-gradient(
			90deg,
			var(--tick) 0 1px,
			transparent 1px var(--tick-width)
		);
	}
	.bars b {
		position: absolute;
		left: 6px;
		top: 3px;
		font-family: var(--mono);
		font-size: 0.66rem;
		font-weight: 450;
		line-height: 1.2;
		color: var(--faint);
	}
	.range {
		position: absolute;
		bottom: 0;
		height: 4px;
		border-radius: 2px;
		background: var(--signal);
	}
	.playhead {
		position: absolute;
		top: 4px;
		bottom: 9px;
		left: -1px;
		z-index: 4;
		width: 2px;
		background: var(--signal);
		pointer-events: none;
	}
	.playhead::before {
		content: '';
		position: absolute;
		left: -4px;
		top: 0;
		border: 5px solid transparent;
		border-top: 6px solid var(--signal);
		border-bottom: 0;
	}
	.playhead.recording {
		background: var(--record);
	}
	.playhead.recording::before {
		border-top-color: var(--record);
	}

	/* the sections */
	.blocks {
		position: relative;
		height: 42px;
	}
	.block {
		position: absolute;
		top: 0;
		height: 42px;
		border-radius: 7px;
		overflow: hidden;
		cursor: pointer;
		touch-action: pan-x;
	}
	/* the outline lies over what is inside, the hatching and the progress too */
	.block::after {
		content: '';
		position: absolute;
		inset: 0;
		z-index: 3;
		border: 1px solid var(--line-2);
		border-radius: inherit;
		pointer-events: none;
	}
	.block:not(.silent) {
		background: var(--panel);
	}
	.block:not(.silent)::after {
		border-color: transparent;
	}
	.block:hover::after {
		border-color: #4a4a55;
	}
	.block.chosen::after {
		border: 1.5px solid var(--signal);
	}
	.block:focus-visible {
		outline-offset: 1px;
	}
	.ground {
		position: absolute;
		inset: 0 auto 0 0;
		display: block;
		border-radius: inherit;
		background: var(--panel-3);
		color: #71717e;
	}
	.ground > :global(canvas) {
		position: absolute;
		inset: 17px 0 2px;
		width: 100%;
		height: 22px;
	}
	.name,
	.count {
		position: absolute;
		z-index: 1;
		top: 4px;
		font-size: 0.76rem;
		line-height: 1.3;
		white-space: nowrap;
	}
	.name {
		left: 8px;
		font-weight: 600;
	}
	.narrow {
		left: 5px;
	}
	.silent .name {
		color: var(--muted);
	}
	.chosen .name,
	.now .name {
		color: var(--text);
	}
	.count {
		right: 8px;
		font-family: var(--mono);
		font-size: 0.7rem;
		line-height: 1.45;
		color: var(--faint);
	}
	.working {
		color: var(--text);
	}
	.words {
		font-family: var(--sans);
		color: var(--muted);
	}
	.track {
		position: absolute;
		inset: auto 0 0;
		z-index: 2;
		height: 3px;
		background: var(--line-2);
	}
	.track i {
		display: block;
		height: 100%;
		background: var(--signal);
		transition: width 0.25s linear;
	}

	/* moving one */
	.grip {
		position: absolute;
		right: 0;
		top: 0;
		z-index: 2;
		display: grid;
		place-items: center;
		width: 26px;
		height: 24px;
		color: var(--text);
		background: var(--panel-3);
		border-bottom-left-radius: 7px;
		opacity: 0;
		cursor: grab;
		touch-action: none;
	}
	.block:hover .grip,
	.held .grip {
		opacity: 1;
	}
	.held {
		z-index: 3;
		opacity: 0.85;
		box-shadow: var(--shadow-float);
	}
	.busy,
	.busy .block,
	.busy .grip {
		cursor: grabbing;
	}
	.gap {
		position: absolute;
		top: -3px;
		bottom: -3px;
		z-index: 4;
		width: 3px;
		margin-left: -1.5px;
		border-radius: 2px;
		background: var(--signal);
	}

	.more {
		display: flex;
		align-self: flex-end;
		align-items: center;
		height: 42px;
		margin-bottom: 9px;
	}
</style>
