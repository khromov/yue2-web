<!--
	The end of the desk, always in view: the whole song's fader and meter, its loudest moment, and how
	hard the limiter has to work, with a key that takes that load off it.
-->
<script lang="ts">
	import { fixed } from '../../../i18n/i18n.svelte';
	import { levelsTexts } from '../../i18n/levels';
	import { gainToDb } from '../../audio/sound';
	import type { Project } from '../../model';
	import { LEVEL_RANGE } from '../../state/edits';
	import { studio } from '../../state/studio.svelte';
	import Fader from '../kit/Fader.svelte';
	import { onFrame } from '../kit/frames';
	import IconButton from '../kit/IconButton.svelte';
	import { dbShort } from '../kit/level-text';
	import LevelMeter from '../kit/LevelMeter.svelte';
	import { levelAfterKey } from '../kit/taper';
	import BalanceBar from './BalanceBar.svelte';
	import DbField from './DbField.svelte';
	import { desk } from './desk.svelte';
	import { reliefOf } from './db';
	import { besideFader } from './ladder';

	let {
		project,
		sections,
		sectionId,
		disabled
	}: {
		project: Project;
		sections: readonly { id: string; name: string }[];
		sectionId: string | null;
		disabled: boolean;
	} = $props();

	const { t } = levelsTexts;
	const { edits, transport } = studio;

	/** dB the bar beside the meter is long. */
	const DEEPEST = 12;

	/** Other levels: what was seen says nothing about them, and all three begin anew. */
	const levels = $derived([project.tracks, project.masterLevel]);
	/** The loudest moment, dB, and the most the limiter took away; null: nothing was heard yet. */
	let peak = $derived<number | null>((void levels, null));
	let most = $derived((void levels, 0));
	let over = $derived((void levels, false));

	const relief = $derived(reliefOf(most));
	const soloed = $derived(project.tracks.some((t) => t.solo));
	const mix = $derived(desk.balance.mix);

	/** The faders glide, and the limiter lets go slowly: what is seen until then is of the old levels (ms). */
	const SETTLES = 400;
	let turnedAt = -SETTLES;

	$effect(() => {
		void levels;
		turnedAt = performance.now();
	});

	$effect(() => {
		if (!transport.playing) return;
		peak = null;
		most = 0;
		return onFrame(() => {
			const { master, limited } = transport;
			if (performance.now() - turnedAt < SETTLES) return;
			const loudest = gainToDb(master.peak);
			if (loudest > (peak ?? -Infinity)) peak = loudest;
			if (loudest > 0) over = true;
			if (limited > most) most = limited;
		});
	});

	/** How much is held back right now, from the top down. */
	function holding(bar: HTMLElement) {
		if (!transport.playing) return;
		const stop = onFrame(() => {
			bar.style.transform = `scaleY(${Math.min(1, transport.limited / DEEPEST)})`;
		});
		return () => {
			stop();
			bar.style.transform = 'scaleY(0)';
		};
	}

	function clearSolo() {
		studio.edit('solo', (p) => ({
			...p,
			tracks: p.tracks.map((x) => (x.solo ? { ...x, solo: false } : x))
		}));
	}

	/** "3.1 dB louder than the whole song". */
	function besideWhole(id: string): string {
		const here = mix.sections[id];
		if (here == null || mix.whole === null) return '–';
		const by = Math.round((here - mix.whole) * 10) / 10;
		if (Math.abs(by) < 0.5) return t('whole.alike');
		const db = fixed(Math.abs(by), 1);
		return by > 0 ? t('whole.louder', { db }) : t('whole.quieter', { db });
	}
</script>

<!-- where a step of the fader in it ends -->
<div
	class="master"
	role="group"
	aria-label={t('whole')}
	onpointerup={() => edits.end()}
	onfocusout={() => edits.end()}
>
	<div class="head">
		<div class="title">
			<h3>{t('whole')}</h3>
			{#if soloed}
				<IconButton label={t('whole.clearSolo')} pressed {disabled} onclick={clearSolo}>
					S
				</IconButton>
			{/if}
		</div>
		<dl>
			<div title={t('whole.peakNote')}>
				<dt>{t('whole.peak')}</dt>
				<dd class={{ loud: peak !== null && peak > 0 }}>{peak === null ? '–' : dbShort(peak)}</dd>
			</div>
			<div title={t('whole.limiterNote')}>
				<dt>{t('whole.limiter')}</dt>
				<dd class={{ loud: relief !== null }}>
					{peak === null ? '–' : dbShort(most >= 0.05 ? -most : 0)}
				</dd>
			</div>
		</dl>
		{#if relief !== null && project.masterLevel > LEVEL_RANGE[0]}
			<button
				type="button"
				class="down"
				title={t('whole.downNote', { db: relief })}
				{disabled}
				onclick={() => {
					edits.setMasterLevel(project.masterLevel - relief);
					edits.end();
				}}
			>
				{t('whole.down', { db: relief })}
			</button>
		{/if}
	</div>

	<div class="pair">
		<Fader
			label={t('whole.level')}
			value={project.masterLevel}
			readout={false}
			{disabled}
			oninput={(db: number) => edits.setMasterLevel(db)}
		/>
		<div class="ladder">
			<LevelMeter
				read={() => besideFader(transport.master)}
				running={transport.playing}
				overs
				bind:over
				name={t('whole')}
			/>
		</div>
		<div class="limiter" title={t('whole.limiterNote')}>
			<div><i {@attach holding}></i></div>
			<span>{t('whole.limiter')}</span>
		</div>
	</div>

	<div class="figures">
		<DbField
			label={t('whole.typed')}
			value={project.masterLevel}
			range={LEVEL_RANGE}
			step={(db: number, k: string, fine: boolean) => levelAfterKey(db, k, fine, 0)}
			{disabled}
			onset={(db: number) => edits.setMasterLevel(db)}
			onend={() => edits.end()}
		/>
	</div>

	{#each sections as section (section.id)}
		{@const total = t('section.total', { section: section.name })}
		{#if !desk.allSections}
			<div class="cell gauge">
				<BalanceBar label={total} here={mix.sections[section.id] ?? null} whole={mix.whole} />
			</div>
		{/if}
		<div class={['cell own', { slim: desk.allSections, here: section.id === sectionId }]}>
			<span class="beside" title={total}>{besideWhole(section.id)}</span>
		</div>
	{/each}
	{#if !sections.length}<div class="cell gauge"></div>
		<div class="cell own"></div>{/if}
</div>

<style>
	.master {
		position: sticky;
		right: 0;
		z-index: 2;
		display: grid;
		grid-column: 1 / -1;
		grid-row: 1 / -1;
		grid-template-rows: subgrid;
		justify-items: center;
		justify-self: end;
		width: var(--master);
		border-left: 1px solid var(--line-2);
		background: linear-gradient(180deg, #202026 0%, var(--panel-2) 120px);
		box-shadow: -14px 0 20px -14px rgba(0, 0, 0, 0.4);
	}
	.head {
		grid-row: 1 / span 3;
		display: grid;
		align-content: start;
		gap: 10px;
		width: 100%;
		padding: 12px 12px 0 14px;
	}
	.title {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 6px;
		/* as high as its key, which comes and goes */
		height: var(--control);
	}
	h3 {
		font-size: 0.86rem;
	}
	dl {
		display: grid;
		gap: 4px;
		margin: 0;
	}
	dl div {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		gap: 8px;
	}
	dt {
		font-size: 0.78rem;
		color: var(--muted);
	}
	dd {
		margin: 0;
		font-family: var(--mono);
		font-size: 0.86rem;
		font-variant-numeric: tabular-nums;
		color: var(--text);
	}
	dd.loud {
		color: var(--warn);
	}
	.down {
		padding: 5px 6px;
		border-radius: var(--key-radius);
		font-size: 0.78rem;
		white-space: nowrap;
	}

	.pair {
		grid-row: 4;
		display: flex;
		gap: 6px;
		min-height: 0;
		padding-top: 6px;
	}
	.ladder {
		padding: 7px 0;
	}
	/* the song's own meter is the one to look at: wider than a stem's */
	.ladder :global(.meter) {
		width: 18px;
	}
	.limiter {
		position: relative;
		display: grid;
		width: 6px;
		padding: 7px 0;
	}
	.limiter div {
		overflow: hidden;
		border-radius: 3px;
		background: var(--well);
		box-shadow: 0 0 0 1px var(--line);
	}
	/* its name stands along it: there is no room below */
	.limiter span {
		position: absolute;
		top: 9px;
		left: calc(100% + 5px);
		writing-mode: vertical-rl;
		font-size: 0.68rem;
		line-height: 1;
		color: var(--muted);
	}
	.limiter i {
		display: block;
		height: 100%;
		transform: scaleY(0);
		transform-origin: top;
		background: var(--warn);
	}
	.figures {
		grid-row: 5;
		margin-bottom: 14px;
		width: 72px;
		padding-top: 4px;
	}

	.cell {
		display: grid;
		justify-items: center;
		align-items: center;
		width: 100%;
	}
	.gauge {
		align-items: stretch;
		padding: 12px 14px 0;
		border-top: 1px solid var(--line-2);
		background: var(--panel);
	}
	.own {
		padding: 6px 12px 12px;
		background: var(--panel);
	}
	.own.slim {
		height: 33px;
		padding: 0 10px;
		border-top: 1px solid var(--line);
	}
	.own.slim.here {
		background: var(--panel-3);
	}
	.beside {
		display: grid;
		place-items: center;
		min-height: 28px;
		font-size: 0.76rem;
		line-height: 1.3;
		text-wrap: balance;
		font-variant-numeric: tabular-nums;
		text-align: center;
		color: var(--muted);
	}
	.slim .beside {
		font-size: 0.69rem;
		line-height: 1.2;
	}
</style>
