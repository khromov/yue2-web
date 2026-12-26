<!--
	One take in the list: hear it, choose it (press its sound), move it in time, keep it, make an AI
	stem of it, and the rest in its menu.
-->
<script lang="ts">
	import type { Clip, Take, Track } from '../../model';
	import { studio } from '../../state/studio.svelte';
	import { waveOf } from '../../state/waves.svelte';
	import { commonTexts } from '../../i18n/common';
	import { recordTexts } from '../../i18n/record';
	import { secondsPerBeat } from '../../model';
	import { timeText } from '../kit/clock';
	import Icon from '../kit/Icon.svelte';
	import IconButton from '../kit/IconButton.svelte';
	import Menu from '../kit/Menu.svelte';
	import type { MenuEntry } from '../kit/menu';
	import { waveGain } from '../kit/wave';
	import Waveform from '../kit/Waveform.svelte';
	import { desk } from './desk.svelte';
	import { fitAgain } from '../shared/bring.svelte';
	import NoteStrip from '../shared/NoteStrip.svelte';
	import Timing from '../shared/Timing.svelte';
	import { runUnder } from './takes';

	let {
		track,
		clip,
		take,
		number,
		start,
		place
	}: {
		track: Track;
		clip: Clip;
		take: Take;
		number: number;
		/** Of the clip, quarter notes from the song's start. */
		start: number;
		/** Where it is, for the names of its keys: "Verse 2". */
		place: string;
	} = $props();

	const { t } = recordTexts;
	const { t: c } = commonTexts;
	const { transport, edits, queue } = studio;
	const p = $derived(studio.project);
	const name = $derived(c('take', { n: number }));
	const full = $derived(t('take.in', { take: name, place }));
	const active = $derived(clip.active === take.id);
	const heard = $derived(transport.isAuditioned(take.id));
	const wave = $derived(waveOf(p, clip, take));
	const seconds = $derived(clip.length * secondsPerBeat(p.tempo));
	const job = $derived(queue.jobFor({ takeId: take.id }));
	const share = $derived(
		heard && transport.playing
			? Math.max(0, Math.min(1, (transport.at - start) / clip.length))
			: undefined
	);
	const what = $derived(
		take.origin.type === 'import' || take.origin.type === 'midi' ? take.origin.name : ''
	);

	const more: MenuEntry[] = $derived([
		...(take.origin.type === 'recording'
			? [
					{
						label: t('take.again'),
						icon: 'again' as const,
						note: t('take.againNote'),
						disabled: desk.live || !studio.canEdit,
						onselect: () => desk.again(track.id, runUnder(p, clip), start)
					}
				]
			: []),
		...(take.origin.type === 'import'
			? [
					{
						label: t('take.fit'),
						icon: 'metronome' as const,
						disabled: !studio.canEdit,
						onselect: () => fitAgain(track, clip, take)
					}
				]
			: []),
		...(take.notes.length
			? [
					{
						label: t('take.asTune'),
						icon: 'note' as const,
						note: t('take.asTuneNote'),
						disabled: !studio.canEdit,
						onselect: () => void edits.useAsTune(take.id)
					}
				]
			: []),
		{
			label: active ? t('take.silence') : t('take.choose'),
			icon: active ? 'mute' : 'check',
			disabled: !studio.canEdit,
			onselect: () => void edits.chooseTake(clip.id, active ? null : take.id)
		},
		null,
		{
			label: c('delete'),
			icon: 'trash',
			danger: true,
			disabled: !studio.canEdit,
			onselect: () => void edits.removeTake(take.id)
		}
	]);
</script>

<li class={{ active, heard }} data-stem={track.kind}>
	<IconButton
		icon={heard ? 'stop' : 'play'}
		label={heard ? t('take.stop') : t('take.play', { take: full })}
		pressed={heard || undefined}
		why={desk.live ? t('take.notNow') : null}
		onclick={() => transport.listen({ type: 'take', takeId: take.id, alone: false })}
	/>
	<button
		type="button"
		class="wave"
		aria-pressed={active}
		aria-label={t('take.chooseThis', { take: full })}
		title={active ? t('take.plays') : t('take.choose')}
		disabled={!studio.canEdit}
		onclick={() => {
			if (!active) void edits.chooseTake(clip.id, take.id);
		}}
	>
		<span class="top">
			<b>{name}</b>
			{#if what && what !== track.name}<span class="file">{what}</span>{/if}
			<span class="end"></span>
			{#if active}<span class="plays"><Icon name="check" size={13} />{t('take.plays')}</span>
			{:else if clip.active === null}<span class="unused">{t('take.unused')}</span>{/if}
			<span class="long">{timeText(seconds, false)}</span>
		</span>
		<span class="sound">
			{#if wave}
				<Waveform
					peaks={studio.waves.of(wave.assetId)}
					from={wave.from}
					to={wave.to}
					gain={waveGain(clip.gain)}
					played={share}
				/>
			{:else}
				<NoteStrip
					notes={take.notes}
					from={take.from / secondsPerBeat(p.tempo)}
					beats={clip.length}
				/>
			{/if}
		</span>
	</button>
	<Timing {take} name={full} />
	<IconButton
		icon={take.kept ? 'kept' : 'keep'}
		label={take.kept ? t('take.unkeep', { take: full }) : t('take.keep', { take: full })}
		pressed={take.kept}
		disabled={!studio.canEdit}
		onclick={() => edits.keepTake(take.id, !take.kept)}
	/>
	<button
		type="button"
		class="stem small"
		disabled={desk.live || track.kind === 'drums'}
		title={track.kind === 'drums' ? t('take.noNotes') : t('take.toStemNote')}
		aria-label={t('take.toStemOf', { take: full })}
		onclick={() => desk.perform(take.id)}
	>
		<Icon name="make" size={16} />
		<span>{job?.kind === 'notes' ? t('take.listening') : t('take.toStem')}</span>
	</button>
	<Menu label={t('take.more', { take: full })} entries={more} align="end">
		{#snippet trigger(props)}
			<IconButton icon="more" label={t('take.more', { take: full })} {...props} />
		{/snippet}
	</Menu>
</li>

<style>
	li {
		display: grid;
		grid-template-columns: 32px minmax(0, 1fr) auto 32px auto 32px;
		align-items: center;
		gap: 6px;
	}
	.wave {
		position: relative;
		display: grid;
		grid-template-rows: 18px 34px;
		gap: 1px;
		height: 62px;
		padding: 4px 9px 5px;
		overflow: hidden;
		border: 1px solid transparent;
		border-radius: 8px;
		background: var(--stem-fill);
		box-shadow: none;
		text-align: left;
	}
	.wave:hover:not(:disabled) {
		border-color: transparent;
		background: var(--stem-fill-2);
	}
	.wave:active:not(:disabled) {
		transform: none;
	}
	.wave:disabled {
		opacity: 1;
	}
	.active .wave,
	.active .wave:hover:not(:disabled) {
		border-color: var(--signal);
		background: var(--stem-fill-2);
	}
	.top {
		display: flex;
		align-items: center;
		gap: 9px;
		min-width: 0;
		font-size: 0.75rem;
		font-weight: 500;
		line-height: 1;
		color: var(--stem-text);
	}
	.top b {
		flex: none;
		font-weight: 650;
	}
	.file {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.end {
		flex: 1;
	}
	.plays {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		flex: none;
		color: var(--signal);
	}
	.unused {
		overflow: hidden;
		color: var(--muted);
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.long {
		flex: none;
		font-family: var(--mono);
	}
	.sound {
		display: block;
		min-width: 0;
		color: var(--stem);
	}
	.stem {
		display: inline-flex;
		align-items: center;
		gap: 7px;
		height: var(--control);
		padding: 0 11px;
		white-space: nowrap;
	}
	@media (max-height: 820px) {
		.wave {
			grid-template-rows: 17px 25px;
			height: 52px;
			padding-block: 3px 4px;
		}
	}
	@media (max-width: 1180px) {
		li {
			grid-template-columns: 32px minmax(0, 1fr) auto 32px auto 32px;
			gap: 3px;
		}
		.stem {
			padding: 0 8px;
		}
	}
</style>
