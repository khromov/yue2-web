<!--
	The Stems tab: every track in a lane over the song, their clips with all takes, and beside them what
	can be done with what is selected. Fills the place it is given; needs nothing from outside but the
	studio's state.
-->
<script lang="ts">
	import '../kit/studio.css';
	import { onMount, tick, untrack } from 'svelte';
	import { stemsTexts } from '../../i18n/stems';
	import { commonTexts } from '../../i18n/common';
	import { studio } from '../../state/studio.svelte';
	import IconButton from '../kit/IconButton.svelte';
	import Menu from '../kit/Menu.svelte';
	import type { MenuEntry } from '../kit/menu';
	import { platform } from '../kit/platform.svelte';
	import { bring, type Place } from '../shared/bring.svelte';
	import { fileKind, mayBeOurs } from '../shared/files';
	import { matches, typesIn } from '../kit/shortcuts';
	import { showKeys } from '../shell/tab-keys.svelte';
	import {
		barNear,
		choose,
		crossesSections,
		duplicate,
		findPlaced,
		followSections,
		lastTake,
		move,
		placeText,
		selected,
		split,
		takeUp,
		trim,
		whyNotSplit
	} from './actions';
	import AddTrack from './AddTrack.svelte';
	import { grabs } from './grab';
	import { snapped } from './grid';
	import Keys from './Keys.svelte';
	import Lane from './Lane.svelte';
	import { sectionNames, trackNames } from '../shared/names';
	import { toasts } from '../kit/toast-list.svelte';
	import { undoAction } from '../shell/news.svelte';
	import NoSong from './NoSong.svelte';
	import Overview from './Overview.svelte';
	import Panel from './Panel.svelte';
	import { clipBeside, lengthOf, placedClips, type PlacedClip } from './placed';
	import Playhead from './Playhead.svelte';
	import Ruler from './Ruler.svelte';
	import { stemsView } from './stems-view.svelte';
	import { TakeSteps } from './take-steps.svelte';
	import { clipPlace, takeNumber } from './texts';
	import { beatAt } from './time-view';
	import { turns } from './wheel';

	const { t } = stemsTexts;
	const { t: c } = commonTexts;
	$effect(platform.look);

	const steps = new TakeSteps((clipId, takeId) => studio.edits.chooseTake(clipId, takeId));

	const project = $derived(studio.project);
	const { sections, meter, tracks, tempo } = $derived(project);
	const names = $derived(sectionNames(sections));
	const beats = $derived(lengthOf({ sections, meter, tracks }));
	const height = $derived(stemsView.laneHeight(tracks.length));
	const source = $derived(stemsView.held && (findPlaced(stemsView.held.clipId)?.placed ?? null));
	const first = $derived(
		tracks.map((track) => placedClips(sections, meter, track)[0]?.clip.id).find(Boolean) ?? null
	);
	/** Beside a clip that was deleted: the keyboard goes on from there, and nothing is selected. */
	let beside = $state<string | null>(null);
	const entry = $derived(
		studio.view.clipId ?? (beside && findPlaced(beside) ? beside : null) ?? first
	);
	/** Where every clip is out of date the panel says it once, and the clips don't each. */
	const word = $derived(
		tracks.some((track) =>
			track.clips.some((clip) => clip.active !== null && !studio.staleReasons(clip.id).length)
		)
	);
	const songJob = $derived(
		studio.queue.jobs.find((j) => j.active && j.kind === 'song' && j.projectId === project.id) ??
			null
	);

	// ------------------------------------------------------------------------------ the place it has

	let scroller: HTMLElement | undefined = $state();
	let desk: HTMLElement | undefined = $state();
	/** Of the lanes with their heads, without the scroll bar; 0: not measured yet. */
	let width = $state(0);
	const heads = $derived(width && width < 760 ? 188 : 216);
	const room = $derived(Math.max(0, width - heads));

	$effect(() => stemsView.follow(project.id, beats, room));

	// before anything is drawn: the panel never names one section and shows another one's take
	untrack(takeUp);
	$effect.pre(() => {
		void studio.view.sectionIds;
		untrack(followSections);
	});

	// a clip that was picked before, on another tab too, is in sight when this one opens
	onMount(() => {
		const found = room ? findPlaced(studio.view.clipId)?.placed : null;
		if (found) stemsView.show(found.from, found.to);
	});

	// ------------------------------------------------------------------------------ the keyboard

	const say = (text: string) => (stemsView.said = text);

	const bodyOf = (clipId: string) =>
		scroller?.querySelector<HTMLElement>(
			`[data-clip="${CSS.escape(clipId)}"] [data-grab="move"]`
		) ?? null;

	/** To a clip, with the view and the keyboard's place. */
	async function go(clipId: string) {
		choose(clipId);
		const found = findPlaced(clipId)?.placed;
		if (found) stemsView.show(found.from, found.to);
		await tick();
		const body = bodyOf(clipId);
		body?.focus({ preventScroll: true });
		body?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
	}

	/** Where a clip went, for who can't see it. */
	function told(clipId: string) {
		const found = findPlaced(clipId)?.placed;
		if (found) say(t('said.place', { from: placeText(found.from), to: placeText(found.to) }));
	}

	function toggleTakes(clipId: string) {
		choose(clipId);
		stemsView.openClip = stemsView.openClip === clipId ? null : clipId;
	}

	/** An edit with the keys: the clip may be on another place of the page then. */
	async function after(done: boolean, clipId: string) {
		studio.edits.end();
		if (!done) return;
		told(clipId);
		await go(clipId);
	}

	/**
	 * It is gone with all its takes: said with the way back. The clip beside it gets the keyboard but
	 * is not selected, or a key pressed twice would delete that one too.
	 */
	function remove(clipId: string, { focus = true } = {}) {
		const found = findPlaced(clipId);
		if (!found) return;
		const lanes = tracks.map((track) => placedClips(sections, meter, track));
		const next = clipBeside(lanes, clipId, 'ArrowRight') ?? clipBeside(lanes, clipId, 'ArrowLeft');
		const place = clipPlace(trackNames(tracks)[found.trackId], found.placed, project);
		if (!studio.edits.removeClip(clipId)) return;
		studio.view.selectClip(null);
		if (stemsView.openClip === clipId) stemsView.openClip = null;
		toasts.show({
			text: () => t('clip.removed', { place }),
			action: undoAction(),
			key: 'clip'
		});
		beside = next;
		if (focus) void tick().then(() => (next ? bodyOf(next) : desk)?.focus({ preventScroll: true }));
	}

	/** Its lane is gone, and the key that had the keyboard with it: the lane that took its place has it. */
	function removeTrack(trackId: string) {
		const at = tracks.findIndex((track) => track.id === trackId);
		const name = trackNames(tracks)[trackId];
		if (!studio.edits.removeTrack(trackId)) return;
		toasts.show({
			text: () => t('lane.removed', { name }),
			action: undoAction(),
			key: 'track'
		});
		requestAnimationFrame(() => {
			const heads = scroller?.querySelectorAll<HTMLElement>('[data-head] .more button') ?? [];
			(heads[Math.min(at, heads.length - 1)] ?? desk)?.focus();
		});
	}

	/** What the arrows do, by what is held with them. */
	function arrow(e: KeyboardEvent, chosen: PlacedClip | null): boolean {
		const along = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0;
		const mod = platform.mac ? e.metaKey : e.ctrlKey;
		if (e.altKey && chosen && !mod) {
			if (along) void after(move(chosen, along, e.shiftKey ? 'beat' : 'bar'), chosen.clip.id);
			else {
				const id = steps.step(chosen.clip, e.key === 'ArrowUp' ? -1 : 1);
				say(t('clip.take', { n: takeNumber(chosen.clip, id), count: chosen.clip.takes.length }));
			}
			return true;
		}
		if (e.shiftKey && along && chosen && !e.altKey) {
			void after(trim(chosen, mod ? 'from' : 'to', along), chosen.clip.id);
			return true;
		}
		if (e.shiftKey || e.altKey || mod) return false;
		const lanes = tracks.map((track) => placedClips(sections, meter, track));
		const next = clipBeside(lanes, chosen?.clip.id ?? null, e.key);
		if (next) void go(next);
		return true;
	}

	function key(e: KeyboardEvent) {
		if (e.defaultPrevented || typesIn(e.target)) return;
		const target = e.target as HTMLElement;
		const clip = target.closest?.('[data-grab="move"]')?.closest<HTMLElement>('[data-clip]');
		const onClip = !!clip;
		/** Pressed beside the clips: the lanes have the keyboard, no control in them. */
		const onDesk = target.classList.contains('desk');
		// the one with the keyboard on it, which need not be the one that is selected
		const chosen = clip ? (findPlaced(clip.dataset.clip!)?.placed ?? null) : selected();
		const is = (shortcut: string) => matches(e, shortcut, platform.mac);
		// a control has its own arrows
		if (/^Arrow|^Home$|^End$/.test(e.key) && (onClip || onDesk)) {
			if (arrow(e, chosen)) e.preventDefault();
			return;
		}
		if (e.key === 'Enter' && onClip && chosen) toggleTakes(chosen.clip.id);
		else if (is('plus') || is('=')) stemsView.zoom(1.4);
		else if (is('-')) stemsView.zoom(1 / 1.4);
		else if (is('0')) stemsView.fit();
		else if (e.key === 'Escape' && stemsView.openClip) stemsView.openClip = null;
		else if (e.key === 'Escape' && chosen) studio.view.selectClip(null);
		else if (!chosen || !studio.canEdit) return;
		else if (is('s')) void after(split(chosen), chosen.clip.id);
		else if (is('mod+d')) {
			const id = duplicate(chosen);
			if (id) void after(true, id);
		} else if (e.key === 'Delete' || e.key === 'Backspace') {
			// held down, or on a clip that only has the keyboard: that one is selected first
			if (e.repeat) return e.preventDefault();
			if (chosen.clip.id === studio.view.clipId) remove(chosen.clip.id);
			else {
				choose(chosen.clip.id);
				say(t('said.selected'));
			}
		} else return;
		e.preventDefault();
	}

	onMount(() =>
		showKeys(
			'stems',
			(
				[
					['keys.go', ['arrowleft', 'arrowright', 'arrowup', 'arrowdown']],
					['keys.takes', 'enter'],
					['keys.take', ['alt+arrowup', 'alt+arrowdown']],
					['keys.move', ['alt+arrowleft', 'alt+arrowright']],
					['keys.moveBeat', ['alt+shift+arrowleft', 'alt+shift+arrowright']],
					['keys.end', ['shift+arrowleft', 'shift+arrowright']],
					['keys.start', ['mod+shift+arrowleft', 'mod+shift+arrowright']],
					['keys.split', 's'],
					['keys.copy', 'mod+d'],
					['keys.delete', 'backspace'],
					['keys.zoom', ['plus', '-']],
					['keys.all', '0']
				] as const
			).map(([text, keys]) => ({ keys, text: () => t(text) }))
		)
	);

	// ------------------------------------------------------------------------------ a clip's menu

	let menuAt = $state<{ x: number; y: number } | null>(null);
	let menuOpen = $state(false);

	/** Asked in every frame while it plays, and seldom another answer. */
	const noSplit = $derived(whyNotSplit(selected()));
	const entries: MenuEntry[] = $derived.by(() => {
		const chosen = selected();
		if (!chosen) return [];
		const { clip } = chosen;
		const locked = !studio.canEdit;
		const bar = barNear(chosen);
		const track = studio.view.track;
		return [
			{
				heading: clipPlace(track ? trackNames(tracks)[track.id] : '', chosen, project)
			},
			{
				label: t('take.aloneNow'),
				icon: 'play',
				disabled: clip.active === null,
				onselect: () =>
					void studio.transport.listen({ type: 'take', takeId: clip.active!, alone: true })
			},
			{
				label: stemsView.openClip === clip.id ? t('takes.close') : t('take.open'),
				icon: 'queue',
				shortcut: 'enter',
				onselect: () => toggleTakes(clip.id)
			},
			null,
			{
				label: t('clip.split'),
				icon: 'scissors',
				shortcut: 's',
				note: noSplit ?? undefined,
				disabled: locked || !!noSplit,
				onselect: () => void split(chosen)
			},
			{
				label: c('duplicate'),
				icon: 'copy',
				shortcut: 'mod+d',
				disabled: locked,
				onselect: () => void duplicate(chosen)
			},
			...(crossesSections(chosen)
				? [
						{
							label: t('clip.cut'),
							icon: 'split',
							note: t('clip.cutNote'),
							disabled: locked,
							onselect: () => void studio.edits.cutAtSections(clip.id)
						} as const
					]
				: []),
			...(bar === null
				? []
				: [
						{
							label: t('clip.toBar', { place: placeText(bar) }),
							icon: 'snap',
							disabled: locked,
							onselect: () => void studio.edits.moveClip(clip.id, bar)
						} as const
					]),
			{
				label: clip.active === null ? t('clip.unsilence') : t('clip.silence'),
				icon: clip.active === null ? 'sound' : 'mute',
				disabled: locked || !clip.takes.length,
				onselect: () => void steps.take(clip.id, clip.active === null ? lastTake(clip) : null)
			},
			null,
			{
				label: c('delete'),
				icon: 'trash',
				shortcut: 'backspace',
				danger: true,
				disabled: locked,
				onselect: () => remove(clip.id)
			}
		];
	});

	// ------------------------------------------------------------------------------ files

	/** Where a file that is held over the lanes would go. */
	let drop = $state.raw<{ beat: number; trackId: string | null; y: number } | null>(null);

	async function take(files: readonly File[], to: Place = {}) {
		const placed = await bring(files, to);
		const last = placed.at(-1);
		if (!last) return;
		await go(last.clipId);
		const from = findPlaced(last.clipId)?.placed.from ?? 0;
		say(t('said.arrived', { name: last.name, place: placeText(from) }));
	}

	function placeOf(e: DragEvent) {
		const box = scroller?.getBoundingClientRect();
		if (!box) return null;
		const beat = snapped(beatAt(stemsView.time, e.clientX - box.left - heads), 'bar', meter);
		const lane = (e.target as Element).closest?.<HTMLElement>('[data-lane]');
		return { beat, trackId: lane?.dataset.lane ?? null, y: e.clientY - box.top };
	}
	function over(e: DragEvent) {
		if (!studio.canEdit || !e.dataTransfer || !mayBeOurs(e.dataTransfer.items)) return;
		e.preventDefault();
		e.dataTransfer.dropEffect = 'copy';
		drop = placeOf(e);
	}
	function dropped(e: DragEvent) {
		const files = [...(e.dataTransfer?.files ?? [])];
		const to = drop;
		drop = null;
		if (!to || !files.some((f) => fileKind(f))) return;
		e.preventDefault();
		e.stopPropagation();
		void take(files.filter(fileKind), { at: to.beat, trackId: to.trackId });
	}

	const scrolls = () => !!scroller && scroller.scrollHeight > scroller.clientHeight + 1;
	const drops = $derived(drop && (drop.beat - stemsView.time.left) * stemsView.time.scale);
</script>

<!-- the keys of what is inside it -->
<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<section
	class={['stems', { empty: !tracks.length }]}
	aria-label={t('title')}
	style:--heads="{heads}px"
	onkeydown={key}
>
	<!-- files can be picked in the menu as well -->
	<!-- svelte-ignore a11y_no_static_element_interactions -->
	<div
		class="desk"
		bind:this={desk}
		tabindex="-1"
		data-own-keys
		ondragover={over}
		ondragleave={(e) => {
			if (!e.currentTarget.contains(e.relatedTarget as Node | null)) drop = null;
		}}
		ondrop={dropped}
		{@attach turns(scrolls)}
	>
		<div class="top">
			<div class="corner"><AddTrack quiet onfiles={(files: File[]) => void take(files)} /></div>
			<Ruler {names} />
		</div>
		<div
			class="scroller"
			id="stems-lanes"
			data-keep-scroll="lanes"
			bind:this={scroller}
			bind:clientHeight={stemsView.height}
			{@attach grabs({ put: (id) => void after(true, id), twice: toggleTakes })}
		>
			<div class="stack" bind:clientWidth={width} role="group" aria-label={t('lanes')}>
				{#each tracks as track, index (track.id)}
					<Lane
						{track}
						{index}
						count={tracks.length}
						{height}
						{sections}
						{meter}
						{tempo}
						{names}
						{steps}
						{source}
						{entry}
						{word}
						onremove={() => removeTrack(track.id)}
						onmenu={(clipId: string, at: { x: number; y: number }) => {
							choose(clipId);
							menuAt = at;
							menuOpen = true;
						}}
					/>
				{/each}
			</div>
			{#if !tracks.length}
				<NoSong job={songJob} onfiles={(files: File[]) => void take(files)} />
			{/if}
		</div>
		{#if room > 0}
			<div class="over" style:left="{heads}px" style:width="{room}px">
				<Playhead />
				{#if drop && drops !== null}
					<div class="drop" style:left="{drops}px">
						<span style:top="{drop.y}px">
							{drop.trackId ? t('drop.track') : t('drop.new')}, {placeText(drop.beat)}
						</span>
					</div>
				{/if}
			</div>
		{/if}
		<footer class={{ gone: !tracks.length }}>
			<div class="tools">
				<IconButton
					size="s"
					icon="scissors"
					label={t('clip.split')}
					shortcut="s"
					why={noSplit}
					disabled={!studio.canEdit}
					onclick={() => {
						const chosen = selected();
						if (chosen) split(chosen);
					}}
				/>
				<IconButton
					size="s"
					icon="copy"
					label={c('duplicate')}
					shortcut="mod+d"
					why={!studio.view.clipId && t('why.noClip')}
					disabled={!studio.canEdit}
					onclick={() => {
						const chosen = selected();
						if (chosen) duplicate(chosen);
					}}
				/>
				<IconButton
					size="s"
					icon="trash"
					label={c('delete')}
					shortcut="backspace"
					why={!studio.view.clipId && t('why.noClip')}
					disabled={!studio.canEdit}
					onclick={() => studio.view.clipId && remove(studio.view.clipId, { focus: false })}
				/>
				<span class="end"></span>
				<Keys />
			</div>
			<Overview {sections} {meter} {tracks} {beats} />
			<div class="zoom">
				<IconButton
					size="s"
					icon="zoom-out"
					label={t('zoom.out')}
					shortcut="-"
					onclick={() => stemsView.zoom(1 / 1.4)}
				/>
				<IconButton
					size="s"
					icon="zoom-in"
					label={t('zoom.in')}
					shortcut="plus"
					onclick={() => stemsView.zoom(1.4)}
				/>
				<button
					type="button"
					class="ghost small"
					aria-pressed={stemsView.fitted}
					title={t('zoom.all')}
					onclick={() => stemsView.fit()}
				>
					{t('zoom.whole')}
				</button>
			</div>
		</footer>
	</div>
	{#if tracks.length}<Panel {names} {steps} />{/if}
	<p class="said" aria-live="polite">{stemsView.said}</p>
</section>

<Menu label={t('clip.menu')} {entries} at={menuAt} bind:open={menuOpen} />

<style>
	.stems {
		position: relative;
		display: grid;
		grid-template-columns: minmax(0, 1fr) 316px;
		height: 100%;
		min-height: 0;
		background: var(--bg);
	}
	@media (max-width: 1180px) {
		.stems {
			grid-template-columns: minmax(0, 1fr) 280px;
		}
	}
	.stems.empty {
		grid-template-columns: minmax(0, 1fr);
	}
	.gone {
		display: none;
	}
	.empty .over {
		bottom: 0;
	}
	.desk:focus {
		outline: none;
	}
	.desk {
		position: relative;
		display: grid;
		grid-template-rows: auto minmax(0, 1fr) auto;
		min-width: 0;
		min-height: 0;
		overscroll-behavior: none;
	}
	.top {
		display: grid;
		grid-template-columns: var(--heads) minmax(0, 1fr);
		border-bottom: 1px solid var(--line-2);
		user-select: none;
		-webkit-user-select: none;
	}
	.corner {
		display: flex;
		align-items: center;
		padding: 0 8px;
		border-right: 1px solid var(--line);
		background: var(--panel);
	}
	.scroller {
		position: relative;
		min-height: 0;
		overflow: hidden auto;
		overscroll-behavior: none;
		scrollbar-width: thin;
		scrollbar-color: var(--line-2) transparent;
		user-select: none;
		-webkit-user-select: none;
	}
	.over {
		position: absolute;
		top: 0;
		bottom: 43px;
		overflow: clip;
		pointer-events: none;
	}
	.drop {
		position: absolute;
		top: 28px;
		bottom: 0;
		border-left: 2px dashed var(--signal);
	}
	.drop span {
		position: absolute;
		left: 10px;
		padding: 4px 9px;
		border-radius: 7px;
		background: var(--panel-3);
		box-shadow: var(--shadow-float);
		font-size: 0.8rem;
		font-weight: 600;
		white-space: nowrap;
	}
	footer {
		display: grid;
		grid-template-columns: var(--heads) minmax(0, 1fr) auto;
		align-items: center;
		height: 43px;
		border-top: 1px solid var(--line-2);
		background: var(--panel);
	}
	.tools {
		display: flex;
		align-items: center;
		gap: 4px;
		height: 100%;
		padding: 0 8px;
		border-right: 1px solid var(--line);
	}
	.end {
		flex: 1;
	}
	footer > :global(.overview) {
		margin: 0 8px;
	}
	.zoom {
		display: flex;
		align-items: center;
		gap: 4px;
		padding-right: 8px;
	}
	.zoom button.ghost {
		min-height: 24px;
		padding: 0 7px;
	}
	.said {
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip-path: inset(50%);
	}
</style>
