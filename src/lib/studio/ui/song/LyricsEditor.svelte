<!--
	A section's words. Under the field lies the same text once more, line by line, with the syllables
	of each on its left and what is off about it on its right; the field itself shows only its caret,
	so the two can't part. Below: whether the words fit the bars, and what would help.
-->
<script lang="ts">
	import { songTexts } from '../../i18n/song';
	import { commonTexts } from '../../i18n/common';
	import type { SectionLyrics } from '../../lyrics/meter';
	import type { Section } from '../../model';
	import { studio } from '../../state/studio.svelte';
	import Icon from '../kit/Icon.svelte';
	import IconButton from '../kit/IconButton.svelte';
	import { setBars } from './desk.svelte';
	import { parted, rowsOf, verdictOf } from './gutter';

	let {
		section,
		name,
		report
	}: {
		section: Section;
		/** "Verse 2" */
		name: string;
		report: SectionLyrics | undefined;
	} = $props();

	const { t } = songTexts;
	const { t: c } = commonTexts;
	const id = $props.id();

	const rows = $derived(rowsOf(section.lyrics, report));
	const verdict = $derived(report?.fit ? verdictOf(report.fit) : null);
	const warns = $derived(
		verdict !== null && ['too-much', 'past-end', 'few-notes'].includes(verdict.code)
	);
	const bars = $derived(verdict && 'bars' in verdict ? verdict.bars : null);
	/** Kinds that are usually sung say so when they have no words. */
	const sings = $derived(!['intro', 'interlude', 'outro', 'lead'].includes(section.kind));

	const noteText = (note: NonNullable<(typeof rows)[number]['note']>) =>
		note.what === 'hurried' ? t('line.hurried') : t(`line.${note.what}`, { count: note.by });

	const set = (lyrics: string) => studio.edits.setLyrics(section.id, lyrics);
</script>

<div class={['lyrics', { empty: !section.lyrics }]}>
	<div class="paper">
		{#each rows as row, i (i)}
			<div class="line">
				<span class={['count', { strong: row.note?.strong }]} aria-hidden="true">
					{#if row.sung}{row.sung}{:else if row.aside}({row.aside}){/if}
				</span>
				<span class="text" aria-hidden="true">
					{#each row.pieces as piece, k (k)}<span class={piece.kind}>{piece.text}</span>{/each}
				</span>
				<span class={['note', { strong: row.note?.strong }]}>
					{#if row.note}
						<span class="said">{noteText(row.note)}</span>
						{#if row.parts && studio.canEdit}
							{@const parts = row.parts}
							<IconButton
								icon="scissors"
								size="s"
								label={t('line.split')}
								onclick={() => {
									set(parted(section.lyrics, i, parts));
									studio.edits.end();
								}}
							/>
						{/if}
					{/if}
				</span>
			</div>
		{/each}
		<textarea
			value={section.lyrics}
			readonly={!studio.canEdit}
			aria-label={t('lyrics.of', { name })}
			aria-describedby={verdict ? `${id}-fit` : undefined}
			placeholder={t(sings ? 'lyrics.placeholder' : 'lyrics.none')}
			spellcheck="false"
			oninput={(e) => set(e.currentTarget.value)}
			onblur={() => studio.edits.end()}></textarea>
	</div>
	{#if verdict?.code === 'fits'}
		<!-- nothing to see to: said to who can't see that nothing is marked -->
		<p class="sr-only" id="{id}-fit">
			{t('fit.fits', { bars: c('bars', { count: section.bars }) })}
		</p>
	{:else if verdict}
		<div class={['fit', { warns }]} id="{id}-fit">
			{#if warns}<Icon name="warning" size={16} />{/if}
			<span>{t(`fit.${verdict.code}`, { bars: c('bars', { count: section.bars }) })}</span>
			{#if studio.canEdit}
				{#if bars}
					<button type="button" class="small" onclick={() => setBars(section, bars)}>
						{t('fit.make', { bars: c('bars', { count: bars }) })}
					</button>
				{/if}
				{#if verdict.code === 'few-notes' || verdict.code === 'many-notes'}
					<button type="button" class="small" onclick={() => studio.edits.setTune(section.id, [])}>
						{t('fit.dropTune')}
					</button>
				{/if}
			{/if}
		</div>
	{/if}
</div>

<style>
	.lyrics {
		--gutter: 40px;
		--side: 168px;
		/* a line of a song is short: what is said of it stands near its end */
		--measure: 33rem;
		--line-height: 26px;
		display: grid;
		gap: 6px;
	}
	.paper {
		position: relative;
		padding: 5px 0;
		border-radius: 8px;
		background: var(--bg-2);
		box-shadow: inset 0 0 0 1px var(--line);
		transition: box-shadow 0.15s;
	}
	.paper:hover {
		box-shadow: inset 0 0 0 1px var(--line-2);
	}
	.paper:has(textarea:focus-visible) {
		box-shadow: inset 0 0 0 1px var(--signal);
	}
	.line {
		display: grid;
		grid-template-columns: var(--gutter) minmax(0, var(--measure)) minmax(var(--side), 1fr);
		align-items: start;
		line-height: var(--line-height);
	}
	.text,
	textarea {
		font-family: var(--sans);
		font-size: 0.97rem;
		font-weight: 400;
		line-height: var(--line-height);
		letter-spacing: normal;
		white-space: pre-wrap;
		overflow-wrap: break-word;
	}
	.text {
		display: block;
		min-height: var(--line-height);
	}
	.aside,
	.tag {
		color: var(--faint);
	}
	textarea,
	textarea:hover:not(:disabled),
	textarea:focus-visible {
		position: absolute;
		inset: 5px auto 5px var(--gutter);
		width: min(var(--measure), 100% - var(--gutter) - var(--side));
		padding: 0;
		border: 0;
		border-radius: 0;
		overflow: hidden;
		background: none;
		box-shadow: none;
		color: transparent;
		caret-color: var(--text);
		resize: none;
	}
	.count {
		padding-right: 12px;
		text-align: right;
		font-family: var(--mono);
		font-size: 0.74rem;
		color: var(--faint);
		user-select: none;
	}
	.count.strong {
		color: var(--warn);
	}
	.note {
		display: flex;
		align-items: center;
		gap: 4px;
		min-height: var(--line-height);
		padding: 0 6px 0 12px;
		font-size: 0.76rem;
		line-height: 1.3;
		color: var(--faint);
	}
	.note.strong {
		color: var(--warn);
	}
	.empty .paper {
		--side: 10px;
		--gutter: 14px;
		--measure: 100%;
	}
	.fit {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: 4px 8px;
		min-height: 26px;
		padding: 0 2px;
		font-size: 0.78rem;
		color: var(--faint);
	}
	.fit > :global(svg) {
		color: var(--warn);
	}
	.fit.warns {
		color: var(--text);
	}
	.fit .small {
		margin-left: 4px;
		padding: 3px 9px;
	}
</style>
