<!--
	Which part of the song is recorded and onto which track, as one line to read and to press; while it
	records, the same place says so in red, with the time.
-->
<script lang="ts">
	import { studio } from '../../state/studio.svelte';
	import { commonTexts } from '../../i18n/common';
	import { recordTexts } from '../../i18n/record';
	import { sectionAt } from '../../state/edits';
	import { secondsPerBeat, type StemKind } from '../../model';
	import Clock from '../kit/Clock.svelte';
	import { timeText } from '../kit/clock';
	import Icon from '../kit/Icon.svelte';
	import Menu from '../kit/Menu.svelte';
	import type { MenuEntry } from '../kit/menu';
	import { stemIcon } from '../kit/stems';
	import { runName } from '../shared/names';
	import { desk, NEW_TRACK } from './desk.svelte';
	import { barNumber } from './rows';

	let {
		sections,
		tracks,
		kind
	}: {
		/** Names of the sections, in order, and of the tracks by id. */
		sections: readonly string[];
		tracks: Readonly<Record<string, string>>;
		kind: StemKind;
	} = $props();

	const { t } = recordTexts;
	const { t: c } = commonTexts;
	const { view, transport } = studio;
	const p = $derived(studio.project);

	const all = $derived(
		!!view.run && view.run.first === 0 && view.run.last === p.sections.length - 1
	);
	const here = $derived.by(() => {
		const i = sectionAt(p, transport.at);
		return i < 0
			? timeText(transport.seconds, false)
			: t('lane.at', {
					bar: barNumber(transport.at, studio.starts[i], p.meter),
					section: sections[i]
				});
	});
	const place = $derived.by(() => {
		if (!view.run) return t('where.playhead');
		return all && view.run.last > 0 ? t('where.whole') : runName(p.sections, view.run);
	});
	const onto = $derived(desk.trackId === null ? t('where.newTrack') : tracks[desk.trackId]);

	const places: MenuEntry[] = $derived([
		{
			label: t('where.playhead'),
			note: here,
			checked: !view.run,
			onselect: () => view.selectRun(null)
		},
		{
			label: t('where.whole'),
			checked: all,
			disabled: !p.sections.length,
			onselect: () => view.selectRun({ first: 0, last: p.sections.length - 1 })
		},
		null,
		...p.sections.map((s, i): MenuEntry => ({
			label: sections[i],
			note: c('bars', { count: s.bars }),
			checked: view.run?.first === i && view.run.last === i,
			onselect: () => view.selectSection(s.id)
		}))
	]);
	const own = $derived(p.tracks.filter((x) => x.kind === 'recording'));
	const others = $derived(p.tracks.filter((x) => x.kind !== 'recording'));
	const trackEntry = (id: string, of: StemKind): MenuEntry => ({
		label: tracks[id],
		icon: stemIcon(of),
		stem: of,
		checked: desk.trackId === id,
		onselect: () => (desk.track = id)
	});
	const onTracks: MenuEntry[] = $derived([
		...own.map((x) => trackEntry(x.id, x.kind)),
		{
			label: t('where.newTrack'),
			icon: 'plus',
			checked: desk.trackId === null,
			onselect: () => (desk.track = NEW_TRACK)
		},
		...(others.length
			? [null, { heading: t('where.asTake') }, ...others.map((x) => trackEntry(x.id, x.kind))]
			: [])
	]);

	const punch = $derived(desk.punch);
	/** What was sung so far in this round. */
	const seconds = () =>
		punch ? Math.max(0, transport.at - punch.from) * secondsPerBeat(p.tempo) : 0;
	const title = $derived(
		desk.phase === 'counting'
			? t('live.counting')
			: desk.phase === 'coming'
				? t('live.coming')
				: desk.phase === 'storing'
					? t('live.storing')
					: t('live.recording')
	);
</script>

<header class={{ live: desk.live, ready: desk.phase === 'counting' || desk.phase === 'coming' }}>
	{#if desk.live || desk.phase === 'storing'}
		<strong><i class="dot"></i>{title}</strong>
		<span class="what">
			{punch?.run ? place : p.sections.length ? here : ''}{#if punch?.loop}<span class="round">
					{t('live.round', { n: desk.round })}
				</span>{/if}
		</span>
		<span class="end"></span>
		<span class="onto">{t('where.onto')} {onto}</span>
		<Clock
			label={t('live.time')}
			read={() => timeText(seconds())}
			running={desk.phase === 'recording'}
			widest="0:00.0"
		/>
	{:else}
		<h2>{t('title')}</h2>
		<div class="line">
			<Menu label={t('where.place')} entries={places}>
				{#snippet trigger(props)}
					<button type="button" class="pick" {...props}>
						<span class="sr-only">{t('where.place')}: </span><span class="text">{place}</span>
						<Icon name="down" size={14} />
					</button>
				{/snippet}
			</Menu>
			<span class="on">{t('where.onto')}</span>
			<Menu label={t('where.track')} entries={onTracks}>
				{#snippet trigger(props)}
					<button type="button" class="pick" data-stem={kind} {...props}>
						<span class="sign">
							<Icon name={desk.trackId === null ? 'plus' : stemIcon(kind)} size={16} />
						</span><span class="sr-only">{t('where.track')}: </span><span class="text">{onto}</span>
						<Icon name="down" size={14} />
					</button>
				{/snippet}
			</Menu>
		</div>
		<span class="end"></span>
		<span class="here">{here}</span>
	{/if}
</header>

<style>
	header {
		display: flex;
		align-items: center;
		gap: 16px;
		min-height: var(--where);
		padding: 0 18px 0 22px;
		border-bottom: 1px solid var(--line);
	}
	.line {
		display: flex;
		align-items: center;
		gap: 8px;
		min-width: 0;
	}
	.pick {
		display: inline-flex;
		align-items: center;
		gap: 7px;
		min-width: 0;
		height: var(--control);
		padding: 0 9px;
		border-radius: var(--key-radius);
		font-size: 0.84rem;
		font-weight: 550;
	}
	.pick > :global(svg:last-child) {
		color: var(--faint);
	}
	.sign {
		color: var(--stem);
	}
	.text {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.on {
		font-size: 0.84rem;
		color: var(--faint);
	}
	.end {
		flex: 1;
	}
	.here {
		font-size: 0.8rem;
		color: var(--faint);
		white-space: nowrap;
	}

	/* recording: the one large coloured area there is, so that nobody misses it */
	header.live {
		border-color: var(--record);
		background: var(--record);
		color: #1f0503;
		--text: #1f0503;
	}
	header.live.ready {
		border-color: var(--line);
		background: var(--stem-recording-fill);
		color: var(--stem-recording-text);
		--text: var(--stem-recording-text);
	}
	strong {
		flex: none;
		display: inline-flex;
		align-items: center;
		gap: 10px;
		font-family: var(--display);
		font-size: 1.02rem;
		font-weight: 650;
		letter-spacing: -0.01em;
	}
	.dot {
		width: 11px;
		height: 11px;
		border-radius: 50%;
		background: currentColor;
	}
	header.live:not(.ready) .dot {
		animation: beat 1.2s ease-in-out infinite;
	}
	@keyframes beat {
		50% {
			opacity: 0.25;
		}
	}
	.what {
		font-size: 0.9rem;
		font-weight: 600;
	}
	.round {
		margin-left: 10px;
		font-weight: 500;
	}
	.onto,
	.what {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.onto {
		font-size: 0.84rem;
		font-weight: 500;
	}
	@media (max-width: 1100px) {
		header {
			gap: 12px;
		}
		h2,
		.here {
			display: none;
		}
	}
</style>
