<!--
	The left end of the desk, always in view: levels to start from, before and now, and whose own
	levels are under the line.
-->
<script lang="ts">
	import { commonTexts } from '../../i18n/common';
	import { levelsTexts } from '../../i18n/levels';
	import { studio } from '../../state/studio.svelte';
	import Icon from '../kit/Icon.svelte';
	import IconButton from '../kit/IconButton.svelte';
	import Segmented from '../kit/Segmented.svelte';
	import { desk } from './desk.svelte';
	import type { OnIt } from '../../model';
	import { STARTS, type NoStart, type Start } from './mix';
	import StartIcon from './StartIcon.svelte';

	let {
		sections,
		sectionId,
		names
	}: {
		/** All of them. */
		sections: readonly { id: string; name: string }[];
		sectionId: string | null;
		/** Of the tracks, by id. */
		names: Readonly<Record<string, string>>;
	} = $props();

	const { t } = levelsTexts;
	const { transport, view } = studio;

	const at = $derived(sections.findIndex((s) => s.id === sectionId));
	const here = $derived(sections[at]);

	const WHY = {
		'no-sound': 'start.noSound',
		'no-voice': 'start.noVoice',
		'one-stem': 'start.oneStem'
	} as const satisfies Record<NoStart, string>;

	/** The last thing done here, for screen readers: the faders show it to everybody else. */
	let news = $state('');

	async function begin(start: Start) {
		if (await desk.begin(start)) news = t('start.done', { start: t(`start.${start}`) });
	}

	function walk(by: 1 | -1) {
		const { id, name } = sections[at + by];
		view.selectSection(id);
		news = name;
	}

	const note = $derived.by(() => {
		if (desk.before) return t('compare.hearing');
		if (!desk.changed) return t('compare.same');
		const { mark } = desk;
		return mark.type === 'start'
			? t('compare.start', { start: t(`start.${mark.start}`) })
			: t(`compare.${mark.type}`);
	});

	const plays = (id: string) => transport.playing && transport.sectionId === id;
	const listen = (id: string) => (plays(id) ? transport.stop() : void transport.playSection(id));
</script>

<div class="side">
	<div class="top">
		<div class="block" role="group" aria-label={t('start')}>
			<h3>{t('start')}</h3>
			<div class="starts">
				{#each STARTS as start (start)}
					{@const no = desk.whyNot(start)}
					{@const why = no ? t(WHY[no]) : null}
					{@const what = t(`start.${start}Note`)}
					<button
						type="button"
						class={{
							on: desk.start === start && !desk.before,
							off: !!why || !studio.canEdit
						}}
						aria-pressed={desk.start === start}
						aria-disabled={why || !studio.canEdit ? true : undefined}
						aria-busy={desk.busy === start}
						aria-label="{t(`start.${start}`)}. {why ?? what}"
						title={why ?? (desk.busy === start ? t('start.working') : what)}
						onclick={() => {
							if (!why && studio.canEdit) void begin(start);
						}}
					>
						<StartIcon {start} /><span>{t(`start.${start}`)}</span>
					</button>
				{/each}
			</div>
			{#each desk.recordings as track (track.id)}
				{@const said = desk.said(track.id)}
				{@const name = names[track.id]}
				<div class="asked">
					<p title={name}>{t('on.what', { name })}</p>
					<Segmented
						label={t('on.what', { name })}
						size="s"
						stretch
						options={[
							{ value: 'voice', label: commonTexts.t('on.voice') },
							{ value: 'instrument', label: commonTexts.t('on.instrument') }
						]}
						value={said ?? ''}
						disabled={!studio.canEdit}
						onchange={(what: string) => void desk.say(track.id, what as OnIt)}
					/>
					{#if !said}
						<p class="note">{t(desk.start === 'instrumental' ? 'on.stillPlays' : 'on.why')}</p>
					{/if}
				</div>
			{/each}
		</div>

		<div class="block" role="group" aria-label={t('compare')}>
			<h3>{t('compare')}</h3>
			<div class="compare">
				<Segmented
					label={t('compare')}
					size="s"
					stretch
					options={[
						{ value: 'before', label: t('compare.before'), disabled: !desk.changed },
						{ value: 'now', label: t('compare.now') }
					]}
					value={desk.before ? 'before' : 'now'}
					onchange={(v) => (desk.before = v === 'before')}
				/>
				{#if desk.changed && !desk.before}
					<IconButton icon="keep" label={t('compare.keep')} onclick={() => desk.keep()} />
				{/if}
			</div>
			<p class="note" role="status">{note}</p>
			{#if desk.before && studio.canEdit}
				<button type="button" class="back" onclick={() => desk.useBefore()}>
					{t('compare.back')}
				</button>
			{/if}
		</div>
		<p class="sr-only" aria-live="polite">{news}</p>
	</div>

	<div class="turn">
		{#if sections.length > 1}
			<Segmented
				label={t('section.which')}
				size="s"
				stretch
				options={[
					{ value: 'one', label: t('section.one') },
					{ value: 'all', label: t('section.all') }
				]}
				value={desk.allSections ? 'all' : 'one'}
				onchange={(which: string) => (desk.allSections = which === 'all')}
			/>
		{/if}
	</div>

	{#if desk.allSections}
		{#each sections as section (section.id)}
			<div class={['entry', { here: section.id === sectionId }]}>
				<button
					type="button"
					class="pick"
					aria-pressed={view.isSelected(section.id)}
					title={section.name}
					onclick={() => view.selectSection(section.id)}
				>
					{section.name}
				</button>
				<IconButton
					icon={plays(section.id) ? 'stop' : 'play'}
					size="s"
					label={plays(section.id)
						? commonTexts.t('stop')
						: t('section.play', { section: section.name })}
					onclick={() => listen(section.id)}
				/>
			</div>
		{/each}
	{:else}
		<div class="one" role="group" aria-label={t('section')}>
			{#if here}
				<h3>{t('section.levelsIn')}</h3>
				<div class="walk">
					<IconButton
						icon="previous"
						label={t('section.previous')}
						disabled={at <= 0}
						onclick={() => walk(-1)}
					/>
					<strong title={here.name}>{here.name}</strong>
					<IconButton
						icon="next"
						label={t('section.next')}
						disabled={at >= sections.length - 1}
						onclick={() => walk(1)}
					/>
				</div>
				<button
					type="button"
					class="play"
					aria-label={plays(here.id)
						? commonTexts.t('stop')
						: t('section.play', { section: here.name })}
					onclick={() => listen(here.id)}
				>
					<Icon name={plays(here.id) ? 'stop' : 'play'} size={16} />{plays(here.id)
						? commonTexts.t('stop')
						: commonTexts.t('play')}
				</button>
				<p class="note">{t('section.key')}</p>
			{:else}
				<p class="note">{t('section.noSections')}</p>
			{/if}
		</div>
	{/if}
</div>

<style>
	.side {
		position: sticky;
		left: 0;
		z-index: 2;
		display: grid;
		grid-column: 1 / -1;
		grid-row: 1 / -1;
		grid-template-rows: subgrid;
		justify-self: start;
		width: var(--side);
		border-right: 1px solid var(--line-2);
		background: var(--bg-2);
		box-shadow: 14px 0 20px -14px rgba(0, 0, 0, 0.4);
	}
	.top {
		grid-row: 1 / span 4;
		display: flex;
		flex-direction: column;
		gap: 20px;
		min-height: 0;
		padding: 14px 12px 0 16px;
		/* a low window, or several recordings to ask about */
		overflow: hidden auto;
		scrollbar-width: thin;
		scrollbar-color: var(--line-2) transparent;
	}
	.block {
		display: grid;
		gap: 8px;
	}
	h3 {
		font-size: 0.8rem;
		font-weight: 600;
		color: var(--muted);
	}

	.starts {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: 4px;
	}
	.starts button {
		display: flex;
		align-items: center;
		gap: 10px;
		height: 36px;
		padding: 0 6px 0 10px;
		border-radius: var(--key-radius);
		font-size: 0.82rem;
		text-align: left;
		white-space: nowrap;
	}
	.starts button :global(svg) {
		color: var(--muted);
	}
	.starts button.on,
	.starts button.on:hover:not(:disabled) {
		border-color: var(--signal-line);
		background: var(--signal-soft);
		color: var(--signal);
	}
	.starts button.on :global(svg) {
		color: var(--signal);
	}
	.starts button.off,
	.starts button.off:hover:not(:disabled) {
		border-color: var(--line);
		background: transparent;
		box-shadow: none;
		color: var(--faint);
		cursor: not-allowed;
	}
	.starts button.off :global(svg) {
		opacity: 0.5;
	}
	.starts button[aria-busy='true'] :global(svg) {
		animation: working 1.1s ease-in-out infinite;
	}
	@keyframes working {
		50% {
			opacity: 0.35;
		}
	}

	.asked {
		display: grid;
		gap: 6px;
		margin-top: 4px;
	}
	.asked > p:first-child {
		overflow: hidden;
		font-size: 0.78rem;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.asked .note {
		color: var(--muted);
	}

	.compare {
		display: grid;
		grid-template-columns: 1fr auto;
		align-items: center;
		gap: 2px;
	}
	.note {
		font-size: 0.74rem;
		line-height: 1.45;
		color: var(--faint);
		text-wrap: pretty;
	}
	.back {
		padding: 6px 8px;
		border-radius: var(--key-radius);
		font-size: 0.8rem;
	}

	.turn {
		grid-row: 5;
		display: grid;
		align-items: end;
		padding: 0 12px 13px 16px;
	}
	.one {
		grid-row: 6 / span 2;
		display: grid;
		justify-items: center;
		align-content: space-between;
		padding: 10px 8px 12px;
		border-top: 1px solid var(--line-2);
	}
	.walk {
		display: grid;
		grid-template-columns: auto minmax(0, 1fr) auto;
		align-items: center;
		width: 100%;
	}
	strong {
		overflow: hidden;
		font-size: 0.86rem;
		font-weight: 650;
		text-align: center;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.play {
		display: flex;
		align-items: center;
		justify-content: center;
		gap: 7px;
		height: 32px;
		padding: 0 14px;
		border-radius: var(--key-radius);
		font-size: 0.8rem;
	}
	.one .note {
		text-align: center;
	}

	.entry {
		display: flex;
		align-items: center;
		gap: 2px;
		padding: 2px 8px;
		border-top: 1px solid var(--line);
	}
	.turn + .entry {
		border-top-color: var(--line-2);
	}
	.entry.here {
		background: var(--panel-2);
	}
	.pick,
	.pick:hover:not(:disabled) {
		flex: 1;
		min-width: 0;
		padding: 4px 8px;
		border: 0;
		background: none;
		box-shadow: none;
		overflow: hidden;
		font-size: 0.8rem;
		text-align: left;
		text-overflow: ellipsis;
		white-space: nowrap;
		color: var(--muted);
	}
	.pick:hover:not(:disabled),
	.here .pick {
		color: var(--text);
	}
	@media (prefers-reduced-motion: reduce) {
		.starts button[aria-busy='true'] :global(svg) {
			animation: none;
		}
	}

	@media (max-height: 820px) {
		.top {
			gap: 12px;
		}
		.starts button {
			height: 32px;
		}
	}
</style>
