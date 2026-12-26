<!--
	The first tab: the song as a sheet of its sections, and beside it what could stand on the place that
	is chosen, with the key that makes the song below. Two columns that scroll by themselves.
-->
<script lang="ts">
	import { onMount } from 'svelte';
	import type { Attachment } from 'svelte/attachments';
	import { songTexts } from '../../i18n/song';
	import { studio } from '../../state/studio.svelte';
	import { dragged, type DragHandlers } from '../kit/dragged';
	import { typesIn } from '../kit/shortcuts';
	import Segmented from '../kit/Segmented.svelte';
	import { sectionName } from '../shared/names';
	import { say } from '../shell/frame.svelte';
	import { showKeys } from '../shell/tab-keys.svelte';
	import AddSection from './AddSection.svelte';
	import ChordPanel from './ChordPanel.svelte';
	import { desk, type PanelSide } from './desk.svelte';
	import Forms from './Forms.svelte';
	import { isBlank } from './forms';
	import MakeBox from './MakeBox.svelte';
	import ProgressionPanel from './ProgressionPanel.svelte';
	import SectionCard from './SectionCard.svelte';
	import SongHead from './SongHead.svelte';

	const { t } = songTexts;

	const p = $derived(studio.project);
	const { sections } = $derived(p);

	/** Eight bars on a line where each still has room for two chords, else four. */
	let width = $state(0);
	const perLine = $derived(width >= 700 ? 8 : 4);

	// ------------------------------------------------------------------------ moving a section

	let list: HTMLElement;
	/** The section in the hand, where it would go, and where the hand is. */
	let moving = $state<{ from: number; to: number; x: number; y: number } | null>(null);

	function grip(index: number): () => DragHandlers {
		return () => ({
			start() {
				studio.view.selectSection(sections[index].id);
			},
			move(_dx, _dy, e) {
				const items = [...list.children].map((el) => el.getBoundingClientRect());
				// before the first one whose middle is below the hand, not counting itself
				const others = items.filter((_, i) => i !== index);
				const next = others.findIndex((b) => e.clientY < b.top + b.height / 2);
				moving = {
					from: index,
					to: next < 0 ? others.length : next,
					x: e.clientX,
					y: e.clientY
				};
			},
			end(_moved, e) {
				const drop = moving;
				moving = null;
				if (!drop || drop.to === drop.from || e.type === 'pointercancel') return;
				studio.edits.moveSection(sections[drop.from].id, drop.to);
				studio.edits.end();
				say(
					t('card.moved', {
						name: sectionName(studio.project.sections, drop.to),
						place: drop.to + 1,
						count: sections.length
					})
				);
			}
		});
	}
	/** The line is drawn above this card; the end of the list is one more. */
	const dropAt = $derived(moving && (moving.to >= moving.from ? moving.to + 1 : moving.to));

	// ------------------------------------------------------------------------ what is looked at

	/** Another song begins at its top. (Every edit is another object, but the same song.) */
	const songId = $derived(p.id);
	let shownId: string | null = null;
	const fromTop: Attachment<HTMLElement> = (sheet) => {
		// come back from another tab it stands where it was left
		if (shownId !== null && shownId !== songId) sheet.scrollTop = 0;
		shownId = songId;
	};

	const cardOf = (id: string | null | undefined) =>
		id ? list.querySelector<HTMLElement>(`[data-section="${id}"]`) : null;
	/** Into sight, unless the hand or the caret is in the sheet already. */
	function show(id: string | null | undefined) {
		const card = cardOf(id);
		if (!card || card.contains(document.activeElement)) return;
		const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
		card.scrollIntoView({ block: 'nearest', behavior: still ? 'auto' : 'smooth' });
	}
	/** Its id alone: the section is another object after every edit of it, and stays where it is. */
	const selected = $derived(studio.view.section?.id ?? null);
	$effect(() => show(selected));
	/** The song is followed as it plays, but not away from words that are being written. */
	function follow(id: string) {
		if (!typesIn(document.activeElement)) show(id);
	}

	onMount(() =>
		showKeys('song', [
			{ keys: ['arrowleft', 'arrowright'], text: () => t('keys.go') },
			{ keys: 'enter', text: () => t('keys.type') },
			{ keys: 's', text: () => t('chord.split') },
			{ keys: ['alt+arrowleft', 'alt+arrowright'], text: () => t('keys.move') },
			{ keys: ['shift+arrowleft', 'shift+arrowright'], text: () => t('keys.stretch') },
			{ keys: 'delete', text: () => t('chord.clear') }
		])
	);
</script>

<div class="song">
	<div class="sheet" data-keep-scroll="sheet" {@attach fromTop}>
		<div class="page" bind:clientWidth={width}>
			<SongHead />
			{#if isBlank(p)}
				<section class="start" aria-labelledby="song-start">
					<h2 id="song-start">{t('form.title')}</h2>
					<p>{t('form.text')}</p>
					<Forms />
				</section>
			{/if}
			<ol bind:this={list} class={{ sorting: moving }}>
				{#each sections as section, i (section.id)}
					<li class={{ drop: dropAt === i, held: moving?.from === i }}>
						<SectionCard
							{section}
							index={i}
							name={sectionName(sections, i)}
							start={studio.starts[i]}
							{perLine}
							report={studio.lyrics.sections[i]}
							state={studio.sectionStates[i]}
							tune={studio.tunes.all[i]}
							compact={moving !== null}
							grip={dragged(grip(i))}
							onheard={() => follow(section.id)}
						/>
					</li>
				{/each}
				{#if dropAt === sections.length}<li class="drop last" aria-hidden="true"></li>{/if}
			</ol>
			<AddSection />
		</div>
	</div>
	<aside aria-label={t('panel.title')}>
		<div class="sides">
			<Segmented
				label={t('panel.title')}
				options={[
					{ value: 'chords', label: t('panel.chords') },
					{ value: 'progressions', label: t('panel.progressions') }
				]}
				value={desk.panel}
				stretch
				onchange={(side: PanelSide) => (desk.panel = side)}
			/>
		</div>
		<div class="panel-body" data-keep-scroll="panel">
			{#if desk.panel === 'chords'}<ChordPanel />{:else}<ProgressionPanel />{/if}
		</div>
		<MakeBox />
	</aside>
</div>
{#if moving}
	<div class="ghost" style:left="{moving.x}px" style:top="{moving.y}px" aria-hidden="true">
		{sectionName(sections, moving.from)}
	</div>
{/if}

<style>
	/* as high as the stage: its two columns scroll, the page doesn't */
	.song {
		position: absolute;
		inset: 0;
		display: grid;
		grid-template-columns: minmax(0, 1fr) 352px;
	}
	.sheet {
		overflow: auto;
		padding: 16px 16px 0 20px;
		scrollbar-gutter: stable;
		scrollbar-width: thin;
	}
	.page {
		display: grid;
		gap: 12px;
		max-width: 1180px;
		margin: 0 auto;
	}
	ol {
		display: grid;
		gap: 12px;
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.sorting {
		gap: 8px;
		user-select: none;
	}
	li {
		position: relative;
		min-width: 0;
	}
	li.held {
		opacity: 0.4;
	}
	li.drop::before {
		content: '';
		position: absolute;
		z-index: 1;
		top: -6px;
		left: 0;
		right: 0;
		height: 3px;
		border-radius: 3px;
		background: var(--text);
	}
	li.last {
		height: 0;
	}
	.ghost {
		position: fixed;
		z-index: 50;
		padding: 8px 14px;
		border: 1px solid var(--line-2);
		border-radius: 9px;
		background: var(--panel-3);
		box-shadow: var(--shadow-float);
		transform: translate(14px, -50%);
		font-family: var(--display);
		font-size: 0.84rem;
		font-weight: 600;
		pointer-events: none;
	}
	.start {
		padding: 22px 20px 20px;
		border: 1px solid var(--line);
		border-radius: var(--desk-radius);
		background: var(--panel);
	}
	.start h2 {
		font-size: 1.5rem;
		font-weight: 700;
		letter-spacing: -0.03em;
	}
	.start p {
		max-width: 60ch;
		margin: 8px 0 16px;
		font-size: 0.92rem;
		color: var(--muted);
	}

	aside {
		display: grid;
		grid-template-rows: auto minmax(0, 1fr) auto;
		min-height: 0;
		border-left: 1px solid var(--line);
		background: var(--panel);
	}
	.sides {
		padding: 12px 16px 10px;
	}
	.panel-body {
		display: grid;
		align-content: start;
		gap: 16px;
		overflow: auto;
		padding: 6px 16px 18px;
	}
	@media (max-width: 1240px) {
		.song {
			grid-template-columns: minmax(0, 1fr) 316px;
		}
		.sheet {
			padding-left: 14px;
			padding-right: 10px;
		}
	}
</style>
