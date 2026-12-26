<!--
	What was sung, played or brought in for the part of the song that is chosen, the newest first; all
	of it when none is. Files come in here too, by the key or dropped anywhere on the tab. Without takes,
	and while one is recorded, there is only its heading: the words need the room.
-->
<script lang="ts">
	import { studio } from '../../state/studio.svelte';
	import { commonTexts } from '../../i18n/common';
	import { recordTexts } from '../../i18n/record';
	import Icon from '../kit/Icon.svelte';
	import IconButton from '../kit/IconButton.svelte';
	import StemName from '../kit/StemName.svelte';
	import { bring } from '../shared/bring.svelte';
	import { ACCEPT } from '../shared/files';
	import { runName } from '../shared/names';
	import { chooseTake } from '../../make/takes';
	import type { Clip, Track } from '../../model';
	import { setTrack } from '../../state/edits';
	import { toasts } from '../kit/toast-list.svelte';
	import { undoAction } from '../shell/news.svelte';
	import { desk } from './desk.svelte';
	import TakeRow from './TakeRow.svelte';
	import { ownClips, runUnder, singersUnder, type OwnClip } from './takes';

	let { tracks }: { tracks: Readonly<Record<string, string>> } = $props();

	const { t } = recordTexts;
	const { t: c } = commonTexts;
	const { intake, view } = studio;
	let picker: HTMLInputElement;

	const p = $derived(studio.project);
	const all = $derived(ownClips(p));
	const shown = $derived(view.run ? ownClips(p, view.run) : all);
	const count = $derived(shown.reduce((n, x) => n + x.takes.length, 0));
	const elsewhere = $derived(all.reduce((n, x) => n + x.takes.length, 0) - count);

	const none = $derived(view.run ? t('takes.noneHere') : t('takes.none'));

	const last = $derived(intake.last);
	const lost = $derived(last?.gaps.reduce((s, g) => s + g.seconds, 0) ?? 0);
	const news = $derived(
		last && last !== desk.seen
			? last.tooLoud
				? t('news.tooLoud')
				: lost > 0.05
					? t('news.gaps')
					: ''
			: ''
	);

	const placeOf = (x: OwnClip) => {
		const run = runUnder(p, x.clip);
		return run ? runName(p.sections, run) : t('takes.behind');
	};
	/** One place and one track: the heading says which. */
	const only = $derived(shown.length === 1 && !desk.live ? shown[0] : null);

	/** Who sings under a recording, unless that is known and wanted. */
	const singersOf = (x: OwnClip): Clip[] =>
		desk.together.has(x.clip.id) || x.track.on === 'instrument' || !studio.canEdit
			? []
			: singersUnder(p, x);
	/** Nobody said yet what the track has. Where a singer sings under it, that is asked first. */
	const asksOn = (x: OwnClip) =>
		studio.canEdit &&
		x.track.kind === 'recording' &&
		!x.track.on &&
		!singersOf(x).length &&
		// once for each track
		shown.find((y) => y.track.id === x.track.id && !singersOf(y).length) === x;
	/** There is room for it in the heading: the takes keep theirs. */
	const inHead = $derived(only !== null && !news && (singersOf(only).length > 0 || asksOn(only)));

	/** In place of the singer, so it is a voice. */
	function silence(track: Track, clips: readonly Clip[], place: string) {
		const done = studio.edit('take.choose', (q) =>
			clips.reduce(
				(r, x) => chooseTake(r, x.id, null),
				track.kind === 'recording' && !track.on ? setTrack(q, track.id, { on: 'voice' }) : q
			)
		);
		if (done)
			toasts.show({
				text: () => t('takes.silenced', { place }),
				action: undoAction(),
				key: 'singer'
			});
	}
</script>

{#snippet singer(x: OwnClip, singers: readonly Clip[])}
	{@const place = placeOf(x)}
	<div class="singer" data-stem="vocals">
		<Icon name="stem-vocals" size={16} />
		<span>{t('takes.singer')}</span>
		<button type="button" class="small" onclick={() => silence(x.track, singers, place)}>
			{t('takes.silence', { place })}
		</button>
		<IconButton
			size="s"
			icon="close"
			label={t('takes.together')}
			onclick={() => desk.together.add(x.clip.id)}
		/>
	</div>
{/snippet}

{#snippet ask(x: OwnClip)}
	<div class="singer" role="group" aria-label={t('on.ask')}>
		<Icon name="microphone" size={16} />
		<span>{t('on.ask')}</span>
		{#each ['voice', 'instrument'] as const as on (on)}
			<button
				type="button"
				class="small"
				onclick={() => void studio.edits.setTrackOn(x.track.id, on)}
			>
				{c(`on.${on}`)}
			</button>
		{/each}
	</div>
{/snippet}

<section>
	<header class={{ told: news || inHead }}>
		<h2>{t('takes.title')}</h2>
		{#if count}<span class="count">{c('takes', { count })}</span>{/if}
		{#if only}
			<span class="count">{placeOf(only)}</span>
			<span class="track">
				<StemName kind={only.track.kind} name={tracks[only.track.id]} size={14} />
			</span>
		{/if}
		{#if elsewhere && view.run}
			<button type="button" class="ghost small" onclick={() => view.selectRun(null)}>
				{t('takes.elsewhere', { count: elsewhere })}
			</button>
		{/if}
		<span class="end"></span>
		{#if news}
			<div class="news" role="status">
				<Icon name="warning" size={17} /><span>{news}</span>
				<IconButton
					size="s"
					icon="close"
					label={t('news.close')}
					onclick={() => (desk.seen = last)}
				/>
			</div>
		{:else if only && inHead}
			{@const singers = singersOf(only)}
			{#if singers.length}{@render singer(only, singers)}{:else}{@render ask(only)}{/if}
		{:else if !desk.live}
			<span class="drop">{shown.length ? t('import.drop') : none}</span>
		{/if}
		<button
			type="button"
			class="small bring"
			disabled={!studio.canEdit || intake.reading || desk.live}
			onclick={() => picker.click()}
		>
			<Icon name="upload" size={16} />{intake.reading ? t('import.reading') : t('import.button')}
		</button>
		<input
			bind:this={picker}
			type="file"
			accept={`${ACCEPT.sound},${ACCEPT.midi}`}
			multiple
			hidden
			onchange={(e) => {
				const files = [...(e.currentTarget.files ?? [])];
				// the same file can be chosen again
				e.currentTarget.value = '';
				void bring(files, desk.place);
			}}
		/>
	</header>

	{#if shown.length && !desk.live}
		<div class="groups" data-keep-scroll="takes">
			{#each shown as x (x.clip.id)}
				{@const place = placeOf(x)}
				{@const singers = singersOf(x)}
				<div class="group">
					{#if !only}
						<h3>
							{place}
							<span class="track">
								<StemName kind={x.track.kind} name={tracks[x.track.id]} size={14} />
							</span>
						</h3>
					{/if}
					{#if !inHead}
						{#if singers.length}{@render singer(x, singers)}{:else if asksOn(x)}{@render ask(
								x
							)}{/if}
					{/if}
					<ul>
						{#each x.takes.toReversed() as { take, number } (take.id)}
							<TakeRow track={x.track} clip={x.clip} {take} {number} start={x.start} {place} />
						{/each}
					</ul>
				</div>
			{/each}
		</div>
	{/if}
</section>

<style>
	section {
		display: flex;
		flex-direction: column;
		min-height: 0;
	}
	header {
		display: flex;
		align-items: center;
		gap: 12px;
		min-height: 46px;
		padding: 0 12px 0 22px;
	}
	.count,
	.drop {
		font-size: 0.8rem;
		color: var(--faint);
		white-space: nowrap;
	}
	.drop {
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.end {
		flex: 1;
	}
	.bring {
		display: inline-flex;
		align-items: center;
		gap: 8px;
		flex: none;
		height: var(--control);
	}
	.groups {
		overflow-y: auto;
		padding: 0 12px 12px 14px;
		scrollbar-width: thin;
		scrollbar-color: var(--line-2) transparent;
	}
	.group + .group {
		margin-top: 12px;
	}
	h3 {
		display: flex;
		align-items: center;
		gap: 12px;
		padding: 0 0 7px 8px;
		font-size: 0.8rem;
	}
	.track {
		font-size: 0.78rem;
		font-weight: 500;
		color: var(--muted);
	}
	ul {
		display: grid;
		gap: 5px;
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.news {
		display: flex;
		align-items: center;
		gap: 9px;
		min-width: 0;
		padding: 5px 0;
		font-size: 0.8rem;
		line-height: 1.35;
		text-wrap: balance;
	}
	.news > :global(svg) {
		flex: none;
		color: var(--warn);
	}
	@media (max-width: 1180px) {
		.told .count,
		.told .track {
			display: none;
		}
	}
	.singer {
		display: flex;
		align-items: center;
		gap: 9px;
		min-height: 32px;
		font-size: 0.82rem;
	}
	.group .singer {
		margin-bottom: 6px;
		padding-left: 8px;
	}
	.singer > :global(svg) {
		flex: none;
		color: var(--stem-text);
	}
</style>
