<!--
	What is in the headphones while recording: a small mixer of its own, so that a singer can have more
	of the piano without changing the song. The tune, the click and one's own voice are here too.
-->
<script lang="ts">
	import { dbToGain, gainToDb } from '../../audio/sound';
	import { GUIDE, TUNE_TRACK } from '../../state/headphones';
	import { GUIDE_TRACKS } from '../../state/guide';
	import { studio } from '../../state/studio.svelte';
	import type { TuneFrom } from '../../state/tunes.svelte';
	import { VOICE_TRACK } from '../../state/reading';
	import { recordTexts } from '../../i18n/record';
	import { voiceTexts } from '../../i18n/voice';
	import { stemIcon } from '../kit/stems';
	import MixRow from './MixRow.svelte';
	import { desk } from './desk.svelte';

	let {
		tracks,
		tuneKind
	}: {
		/** Names by id. */
		tracks: Readonly<Record<string, string>>;
		/** Where the tune to sing is from; null: there is none. */
		tuneKind: TuneFrom | null;
	} = $props();

	const { t } = recordTexts;
	const { transport, intake, setup, headphones, reader } = studio;
	const running = $derived(transport.playing);
	/** Those with something to hear. */
	const some = $derived(
		studio.project.tracks.filter((x) => x.clips.some((clip) => clip.active !== null))
	);
	const guideLevel = () => {
		const all = GUIDE_TRACKS.map((id) => transport.level(id));
		return {
			peak: all.reduce((a, l) => a + l.peak, 0),
			rms: Math.hypot(...all.map((l) => l.rms))
		};
	};
	const click = $derived(transport.metronome);
</script>

<section>
	<header>
		<h2>{t('hear.title')}</h2>
		{#if headphones.changed}
			<button type="button" class="ghost small" onclick={() => headphones.reset()}>
				{t('hear.reset')}
			</button>
		{/if}
	</header>
	<div class="rows">
		{#each some as x (x.id)}
			<MixRow
				name={tracks[x.id]}
				icon={stemIcon(x.kind)}
				stem={x.kind}
				db={headphones.levelOf(x.id)}
				on={headphones.isOn(x.id)}
				why={desk.live && desk.punch?.trackId === x.id ? t('hear.replaced') : null}
				read={() => transport.level(x.id)}
				{running}
				onlevel={(level: number) => headphones.set(x.id, { level })}
				onswitch={(on: boolean) => headphones.set(x.id, { on })}
			/>
		{/each}
		{#if transport.guided}
			<MixRow
				name={t('hear.guide')}
				icon="note"
				db={headphones.levelOf(GUIDE)}
				on={headphones.isOn(GUIDE)}
				read={guideLevel}
				{running}
				onlevel={(level: number) => headphones.set(GUIDE, { level })}
				onswitch={(on: boolean) => headphones.set(GUIDE, { on })}
			/>
		{/if}
		{#if some.length || transport.guided}<hr />{/if}
		{#if tuneKind}
			<MixRow
				name={t('hear.tune')}
				icon="stem-lead"
				db={headphones.tuneDb}
				on={headphones.tuneOn}
				read={() => transport.level(TUNE_TRACK)}
				{running}
				onlevel={(db: number) => (headphones.tuneDb = db)}
				onswitch={(on: boolean) => (headphones.tuneOn = on)}
			/>
		{/if}
		{#if reader.on && !reader.silence}
			<MixRow
				name={voiceTexts.t('row')}
				icon="read-aloud"
				db={headphones.levelOf(VOICE_TRACK)}
				on={headphones.isOn(VOICE_TRACK)}
				read={() => transport.level(VOICE_TRACK)}
				{running}
				onlevel={(level: number) => headphones.set(VOICE_TRACK, { level })}
				onswitch={(on: boolean) => headphones.set(VOICE_TRACK, { on })}
			/>
		{/if}
		<MixRow
			name={t('hear.click')}
			icon="metronome"
			db={gainToDb(click.level)}
			top={0}
			on={click.on}
			onlevel={(db: number) => transport.setMetronome(click.on, dbToGain(db))}
			onswitch={(on: boolean) => transport.setMetronome(on)}
		/>
		<MixRow
			name={t('hear.self')}
			icon="microphone"
			db={null}
			on={setup.values.input.monitor}
			onswitch={(on: boolean) => intake.setMonitor(on)}
		/>
	</div>
	{#if setup.values.input.monitor}
		<p class="hint">{t('hear.selfNote')}</p>
	{:else if headphones.tuneOn && tuneKind === 'guide'}
		<p class="hint">{t('hear.tuneMade')}</p>
	{:else}
		<p class="hint">{t('hear.note')}</p>
	{/if}
</section>

<style>
	header {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 10px;
		min-height: 30px;
		margin-bottom: 6px;
	}
	.rows {
		display: grid;
		gap: 1px;
	}
	hr {
		width: 100%;
		margin: 6px 0;
		border: 0;
		border-top: 1px solid var(--line);
	}
	.hint {
		margin-top: 10px;
	}
</style>
