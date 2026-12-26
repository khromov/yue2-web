<!--
	The studio in a window too narrow for it (a phone, a tablet held upright): the song can be heard
	and another one chosen, and Quick song makes one from here.
-->
<script lang="ts">
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import LanguageSwitch from '../../../ui/LanguageSwitch.svelte';
	import { commonTexts } from '../../i18n/common';
	import { kitTexts } from '../../i18n/kit';
	import { shellTexts } from '../../i18n/shell';
	import { writeAddress } from '../../state/address';
	import { studio } from '../../state/studio.svelte';
	import Clock from '../kit/Clock.svelte';
	import { timeText } from '../kit/clock';
	import Icon from '../kit/Icon.svelte';
	import { playOrStop } from './frame.svelte';
	import { sectionNames, songName } from '../shared/names';
	import Mark from './Mark.svelte';

	const { t } = shellTexts;
	const { library, transport } = studio;

	const project = $derived(studio.project);
	const names = $derived(sectionNames(project.sections));
	const rest = $derived(
		writeAddress(page.url.search, { tab: null, project: null }) as '' | `?${string}`
	);
	const total = $derived(transport.beats || 1);
</script>

<div class="small-page">
	<header>
		<Mark />
		<LanguageSwitch />
	</header>

	<main>
		<h1>{songName(project)}</h1>
		<div class="deck">
			<button
				type="button"
				class={['play', { live: transport.playing }]}
				aria-label={commonTexts.t(transport.playing ? 'stop' : 'play')}
				onclick={playOrStop}
			>
				<Icon name={transport.playing ? 'stop' : 'play'} size={30} />
			</button>
			<Clock
				label={kitTexts.t('clock.time')}
				read={() => timeText(transport.seconds)}
				running={transport.playing}
				size="l"
				widest="0:00.0"
			/>
		</div>
		{#if !transport.hasSound}<p class="chords">{t('small.chords')}</p>{/if}

		<ol aria-label={t('strip.label')}>
			{#each project.sections as s, i (s.id)}
				{@const from = studio.starts[i]}
				{@const beats = studio.starts[i + 1] - from}
				<li class={{ now: transport.playing && transport.sectionId === s.id }}>
					<button type="button" onclick={() => void transport.playSection(s.id)}>
						<span>{names[i]}</span>
						<span class="bars">{commonTexts.t('bars', { count: s.bars })}</span>
						<i
							style:width={`${Math.max(0, Math.min(1, (transport.at - from) / beats)) * 100}%`}
							style:opacity={transport.at > from && transport.at < total ? 1 : 0}
						></i>
					</button>
				</li>
			{/each}
		</ol>

		{#if (library.list?.length ?? 0) > 1}
			<label for="small-song">{t('small.which')}</label>
			<select
				id="small-song"
				value={project.id}
				onchange={(e) => void library.open(e.currentTarget.value)}
			>
				{#each library.list ?? [] as p (p.id)}
					<option value={p.id}>{songName(p.id === project.id ? project : p)}</option>
				{/each}
			</select>
		{/if}

		<div class="words">
			<p>{t('small.text')}</p>
			<p>{t('small.quick')}</p>
			<a class="button primary" href={resolve(`/quick${rest}`)}>{t('small.quickLink')}</a>
		</div>
	</main>
</div>

<style>
	.small-page {
		max-width: 560px;
		min-height: 100dvh;
		margin: 0 auto;
		padding: 14px 18px 40px;
	}
	header {
		display: flex;
		align-items: center;
		justify-content: space-between;
	}
	main {
		display: grid;
		gap: 22px;
		padding-top: 34px;
	}
	h1 {
		font-family: var(--display);
		font-size: clamp(1.6rem, 7.5vw, 2.4rem);
		font-weight: 750;
		letter-spacing: -0.03em;
		line-height: 1.08;
		overflow-wrap: anywhere;
	}
	.deck {
		display: flex;
		align-items: center;
		gap: 22px;
	}
	.play {
		display: grid;
		place-items: center;
		width: 72px;
		height: 72px;
		border-radius: 18px;
	}
	.play.live,
	.play.live:hover:not(:disabled) {
		border-color: transparent;
		background: var(--signal);
		color: var(--signal-ink);
	}
	.chords {
		margin-top: -8px;
		font-size: 0.86rem;
		color: var(--muted);
	}
	ol {
		margin: 0;
		padding: 0;
		list-style: none;
		border-top: 1px solid var(--line);
	}
	li {
		border-bottom: 1px solid var(--line);
	}
	li button {
		position: relative;
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		gap: 12px;
		width: 100%;
		min-height: 48px;
		padding: 13px 0;
		border: 0;
		border-radius: 0;
		background: none;
		box-shadow: none;
		font-size: 0.94rem;
		text-align: left;
		color: var(--muted);
	}
	li button:hover:not(:disabled) {
		background: var(--panel);
		color: var(--text);
	}
	.now button {
		color: var(--text);
	}
	.bars {
		font-size: 0.8rem;
		font-weight: 400;
		color: var(--faint);
	}
	li i {
		position: absolute;
		left: 0;
		bottom: -1px;
		height: 2px;
		background: var(--signal);
	}
	label {
		margin-bottom: -14px;
	}
	.words {
		display: grid;
		gap: 10px;
		justify-items: start;
		padding-top: 6px;
		font-size: 0.92rem;
		line-height: 1.6;
		color: var(--muted);
	}
	.words .button {
		margin-top: 6px;
	}
</style>
