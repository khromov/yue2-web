<!--
	The words and chords of the song to sing from, rolling by as it plays: the line that is now stands
	at one place, those to come below it. A line's chords stand over its bars; where there is a tune the
	words stand where it has them, and light up as they are due. Where nobody knows that, only the line
	is told, not the word. Only whole lines are shown: half of one is nothing to sing from.
-->
<script lang="ts">
	import type { Attachment } from 'svelte/attachments';
	import { studio } from '../../state/studio.svelte';
	import { recordTexts } from '../../i18n/record';
	import { prettyChord } from '../../theory/chords';
	import { layWords, rowAt, shareOf, sungBy, type PromptRow } from './rows';

	let {
		rows,
		names,
		rest,
		playing,
		onseek
	}: {
		rows: readonly PromptRow[];
		/** Of the sections. */
		names: readonly string[];
		/** The beat shown while it doesn't play. */
		rest: number;
		playing: boolean;
		onseek: (beat: number) => void;
	} = $props();

	const { t } = recordTexts;
	const { transport } = studio;
	/** From the top, px: where the line that is now stands. The same whatever the height is. */
	const NOW = 12;

	const at = $derived(playing ? transport.at : rest);
	const now = $derived(rowAt(rows, at));
	const sung = $derived(playing && rows[now] ? sungBy(rows[now].words, at) : 0);

	/** The line that is now, at its place. */
	const rolled: Attachment<HTMLElement> = (roll) => {
		const row = roll.querySelector<HTMLElement>(`[data-row="${now}"]`);
		if (!row || !rows.length) return;
		// a section's name stays in view with its first line
		roll.scrollTop = Math.max(0, row.offsetTop - NOW);
	};

	/** Hides the lines that the edge cuts through; what is under their words may be cut. */
	const whole: Attachment<HTMLElement> = (row) => {
		const seen = new IntersectionObserver(
			([entry]) => row.classList.toggle('cut', entry.intersectionRatio < 0.98),
			{ root: row.parentElement, rootMargin: '4px 0px 14px', threshold: 0.98 }
		);
		seen.observe(row);
		return () => seen.disconnect();
	};

	/** Every word over its moment, again whenever the line gets another width. */
	const laid =
		(row: PromptRow): Attachment<HTMLElement> =>
		(node) => {
			const lay = () => {
				node.style.removeProperty('--fit');
				const spans = [...node.children] as HTMLElement[];
				const { x, scale } = layWords(
					row.words.map((w, i) => ({ at: w.at, width: spans[i]?.offsetWidth ?? 0 })),
					row,
					node.clientWidth
				);
				node.style.setProperty('--fit', String(scale));
				spans.forEach((s, i) => (s.style.left = `${x[i]}px`));
			};
			const seen = new ResizeObserver(lay);
			seen.observe(node);
			void document.fonts.ready.then(lay);
			return () => seen.disconnect();
		};
</script>

<div class="roll" data-keep-scroll="words" {@attach rolled} role="region" aria-label={t('row.all')}>
	{#each rows as row, i (row.key)}
		<!-- the arrows and the lane under it do the same with the keyboard -->
		<button
			type="button"
			class={['row', { now: i === now, past: i < now, bare: !row.words.length }]}
			data-row={i}
			tabindex="-1"
			title={t('row.from')}
			onclick={() => onseek(row.from)}
			{@attach whole}
		>
			{#if row.first}<span class="name">{names[row.section]}</span>{/if}
			<span class="chords">
				{#each row.chords as c (c.from)}
					<span
						class={{ sounds: i === now && at >= c.from - 0.01 && at < c.to - 0.01 }}
						style:left="{100 * shareOf(row, c.from)}%"
						style:max-width="{100 * (shareOf(row, c.to) - shareOf(row, c.from))}%"
					>
						{prettyChord(c.chord)}
					</span>
				{/each}
			</span>
			<span class="track">
				{#each row.bars as bar (bar)}
					<i style:left="{100 * shareOf(row, bar)}%"></i>
				{/each}
				{#if i === now && playing}
					<b style:transform="scaleX({shareOf(row, at)})"></b>
				{/if}
			</span>
			{#if row.words.length}
				<span class="words" {@attach laid(row)}>
					{#each row.words as w, n (n)}<span class={{ sung: i === now && n < sung }}>
							{w.text}
						</span>{/each}
				</span>
			{/if}
		</button>
	{/each}
	<div class="after"></div>
</div>

<style>
	.roll {
		position: relative;
		height: 100%;
		overflow-y: auto;
		padding: 0 28px;
		scroll-behavior: smooth;
		scrollbar-width: thin;
		scrollbar-color: var(--line-2) transparent;
	}
	.row {
		display: block;
		width: 100%;
		padding: 0 0 14px;
		border: 0;
		border-radius: 0;
		background: none;
		box-shadow: none;
		text-align: left;
		color: var(--faint);
	}
	.row:hover:not(:disabled) {
		background: none;
		border-color: transparent;
		color: var(--muted);
	}
	.row:active:not(:disabled) {
		transform: none;
	}
	/* set where it is seen how much of it there is (whole) */
	.row:global(.cut) {
		opacity: 0;
		pointer-events: none;
	}
	.row.now,
	.row.now:hover:not(:disabled) {
		color: var(--text);
	}
	.name {
		display: block;
		padding: 10px 0 6px;
		font-size: 0.82rem;
		font-weight: 650;
		color: var(--muted);
	}
	.chords {
		position: relative;
		display: block;
		height: 22px;
		font-family: var(--mono);
		font-size: 0.92rem;
		font-weight: 500;
		line-height: 20px;
	}
	.chords span {
		position: absolute;
		padding-right: 6px;
		overflow: hidden;
		text-overflow: clip;
		white-space: nowrap;
	}
	.now .chords {
		color: var(--muted);
	}
	.now .chords .sounds {
		color: var(--text);
	}
	.track {
		position: relative;
		display: block;
		height: 7px;
	}
	/* bar lines, standing on nothing until the line is now */
	.track i {
		position: absolute;
		top: 0;
		width: 1px;
		height: 7px;
		background: var(--line-2);
	}
	.now .track {
		border-bottom: 1px solid var(--line-2);
	}
	.now .track i {
		background: var(--tick);
	}
	.track b {
		position: absolute;
		left: 0;
		bottom: -1.5px;
		width: 100%;
		height: 2px;
		transform-origin: 0 0;
		background: var(--signal);
	}
	.words {
		position: relative;
		display: block;
		height: calc(1.35 * var(--words));
		margin-top: 4px;
		font-size: calc(var(--words) * var(--fit, 1));
		font-weight: 550;
		letter-spacing: -0.01em;
		line-height: calc(1.35 * var(--words));
	}
	.words span {
		position: absolute;
		white-space: pre;
	}
	.words .sung {
		color: var(--signal);
	}
	/* the last line can come to its place too */
	.after {
		height: calc(100% - var(--row));
	}
	@media (max-width: 1180px) {
		.roll {
			padding: 0 20px;
		}
	}
</style>
