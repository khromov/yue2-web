<!--
	What goes into a file, over the file's length: the sections, the mix, and a lane for each stem that
	it is made of. Once made, the sound itself stands in its place and can be played: the mix, or every
	file of the ZIP. While it is made, the map lights up as far as it has come.
-->
<script lang="ts">
	import { exportTexts } from '../../i18n/export';
	import { studio } from '../../state/studio.svelte';
	import Clock from '../kit/Clock.svelte';
	import { timeText } from '../kit/clock';
	import Hatch from '../kit/Hatch.svelte';
	import Icon from '../kit/Icon.svelte';
	import IconButton from '../kit/IconButton.svelte';
	import { firstThatFits, sectionForms } from '../kit/section-names';
	import { textWidth } from '../kit/text-width.svelte';
	import { dbSpoken } from '../kit/level-text';
	import { stemIcon } from '../kit/stems';
	import Waveform from '../kit/Waveform.svelte';
	import { waveGain } from '../kit/wave';
	import { gainToDb } from '../../audio/sound';
	import { player } from './desk.svelte';
	import type { Made, MadeSound } from './exporter.svelte';
	import FileWave from './FileWave.svelte';
	import { liftOf } from '../stems/draw';
	import type { Lane } from './lanes';

	let {
		lanes,
		sections,
		mix = false,
		each = false,
		tall = false,
		made = null,
		done = null
	}: {
		lanes: readonly Lane[];
		/** Shares of the width, as the lanes' blocks. */
		sections: readonly { index: number; name: string; left: number; width: number }[];
		/** With a lane for the mix. */
		mix?: boolean;
		/** Every lane is a file of its own. */
		each?: boolean;
		/** High enough to tell notes apart. */
		tall?: boolean;
		made?: Made | null;
		/** 0..1 while it is being made. */
		done?: number | null;
	} = $props();

	const { t } = exportTexts;
	/** More lanes than this are lower, for all to be seen at once. */
	const MANY = 7;

	const soundOf = (id: string): MadeSound | null =>
		(each || id === 'mix' ? made?.sounds.find((s) => s.id === id) : null) ?? null;
	const whole = $derived(soundOf('mix'));
	const nameOf = (s: MadeSound) => (s.stem ? s.name.replace(/\.wav$/, '') : t('file.mix'));
	const at = $derived(player.current === 'mix' ? player.at : 0);
	/** Px the song's length takes; and a name as .section draws it, with what is beside it. */
	let width = $state(0);
	const NAME_FONT = '550 11.52px Geist';
	const NAME_EDGES = 14;
	const forms = $derived(sectionForms(studio.project.sections));
	const nameIn = (s: { index: number; width: number }) =>
		firstThatFits(forms[s.index] ?? [], s.width * width - NAME_EDGES, (text) =>
			textWidth(text, NAME_FONT)
		);
	const percent = (share: number) => `${share * 100}%`;
</script>

{#snippet play(sound: MadeSound, size: 's' | 'm' | 'l')}
	{@const on = player.playing && player.current === sound.id}
	<IconButton
		{size}
		face={size !== 's'}
		icon={on ? 'pause' : 'play'}
		label={on ? t('pause', { name: nameOf(sound) }) : t('play', { name: nameOf(sound) })}
		pressed={on || undefined}
		onclick={() => void player.toggle(sound.id, sound.blob)}
	/>
{/snippet}

<div
	class={['map', { each, tall, made, many: lanes.length > MANY, making: done !== null }]}
	style:--export-done={percent(done ?? 0)}
>
	<div class="ruler" aria-hidden="true">
		<span></span>
		<div class="time" bind:clientWidth={width}>
			{#each sections as s (s.index)}
				<div class="section" style:left={percent(s.left)} style:width={percent(s.width)}>
					<span>{nameIn(s)}</span>
				</div>
			{/each}
		</div>
		{#if each && made}<span class="unit">{t('peak')}</span>{/if}
	</div>

	{#if mix}
		<div class="lane whole">
			<div class="name">
				{#if whole}{@render play(whole, each ? 's' : 'l')}{/if}
				{#if whole?.facts && !each}
					<Clock
						label={t('time')}
						read={() => timeText(at, false)}
						size="m"
						widest={timeText(whole.facts.seconds, false)}
					/>
				{:else}
					<Icon name="sound" size={16} />
					<span class="words">{t('file.mix')}</span>
				{/if}
			</div>
			<div class="time">
				{#if whole?.facts}
					<FileWave sound={whole} facts={whole.facts} name={nameOf(whole)} />
				{:else if whole}
					<p class="hint"><span>{t('noPicture')}</span></p>
				{:else if done === null}
					<p class="hint"><span>{t(each ? 'hint.stems' : 'hint.mix')}</span></p>
				{/if}
			</div>
			{#if each && made}
				<div class="level">
					{#if whole?.facts}
						<span class="sr">{t('peak')}</span>
						{dbSpoken(whole.facts.peak ? gainToDb(whole.facts.peak) : -Infinity)}
					{/if}
				</div>
			{/if}
		</div>
	{/if}

	<ul>
		{#each lanes as lane (lane.id)}
			{@const sound = soundOf(lane.id)}
			{@const lift = liftOf(
				sound?.facts
					? [sound.facts.peaks]
					: lane.blocks.map((b) => (b.wave ? studio.waves.of(b.wave.assetId) : null))
			)}
			<li class={['lane', { left: lane.left }]} data-stem={lane.stem}>
				<div class="name">
					{#if sound}{@render play(sound, 's')}{/if}
					<Icon name={lane.stem ? stemIcon(lane.stem) : 'note'} size={16} />
					<span class="words">{lane.name}</span>
					{#if lane.left}<span class="off">{t('leftOut')}</span>{/if}
				</div>
				<div class="time">
					{#if sound?.facts}
						<!-- as large as in Stems; the mix alone shows how loud it is -->
						<FileWave {sound} facts={sound.facts} name={nameOf(sound)} gain={lift} />
					{:else}
						{#each lane.blocks as b (b.id)}
							{@const stale = b.clipId !== null && studio.staleReasons(b.clipId).length > 0}
							<div
								class={['block', { word: b.text, stale }]}
								style:left={percent(b.left)}
								style:width={percent(b.width)}
							>
								{#if stale}<Hatch />{/if}
								{#if b.wave}
									<Waveform
										peaks={studio.waves.of(b.wave.assetId)}
										from={b.wave.from}
										to={b.wave.to}
										gain={waveGain(b.gain) * lift}
									/>
								{:else if b.notes}
									<svg viewBox="0 0 1 1" preserveAspectRatio="none" aria-hidden="true">
										<path d={b.notes} />
									</svg>
								{:else}{b.text}{/if}
							</div>
						{/each}
					{/if}
				</div>
				{#if each && made}
					<div class="level">
						{#if sound?.facts}
							{@const { peak } = sound.facts}
							<span class="sr">{t('peak')}</span>
							{dbSpoken(peak ? gainToDb(peak) : -Infinity)}
						{/if}
					</div>
				{/if}
			</li>
		{/each}
	</ul>

	<div class="bounds" aria-hidden="true">
		{#each sections as s (s.index)}<i style:left={percent(s.left)}></i>{/each}
		{#if done !== null}<b style:left="var(--export-done)"></b>{/if}
	</div>
</div>

<style>
	/* how far a file has come: registered, so that it can glide */
	@property --export-done {
		syntax: '<percentage>';
		inherits: true;
		initial-value: 0%;
	}
	.map {
		--gutter: 164px;
		--facts: 0px;
		--row: 34px;
		position: relative;
		border: 1px solid var(--line);
		border-radius: var(--desk-radius);
		background: var(--well);
		overflow: hidden;
		transition: --export-done 0.35s linear;
	}
	.many {
		--row: 28px;
	}
	.each {
		--row: 40px;
	}
	.each.made {
		--facts: 84px;
	}
	.tall {
		--row: 58px;
	}
	ul {
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.ruler,
	.lane {
		display: grid;
		grid-template-columns: var(--gutter) minmax(0, 1fr);
		padding-right: var(--facts);
	}
	.ruler {
		height: 26px;
		border-bottom: 1px solid var(--line);
		background: var(--panel);
	}
	.time {
		position: relative;
		overflow: hidden;
	}
	.unit {
		position: absolute;
		right: 12px;
		font-size: 0.72rem;
		line-height: 25px;
		color: var(--faint);
	}
	.section {
		position: absolute;
		inset-block: 0;
		container-type: inline-size;
	}
	.section span {
		display: block;
		padding: 0 7px;
		font-size: 0.72rem;
		font-weight: 550;
		line-height: 25px;
		color: var(--muted);
		white-space: nowrap;
	}
	/* no room for its letters either */
	@container (max-width: 26px) {
		.section span {
			display: none;
		}
	}
	.lane {
		position: relative;
		height: var(--row);
	}
	.lane + .lane {
		border-top: 1px solid var(--line);
	}
	.name {
		display: flex;
		align-items: center;
		gap: 8px;
		min-width: 0;
		padding: 0 10px 0 14px;
		border-right: 1px solid var(--line);
		background: var(--panel);
		font-size: 0.8rem;
		color: var(--text);
	}
	.name > :global(svg) {
		color: var(--stem, var(--muted));
	}
	.each.made .name {
		padding-left: 8px;
	}
	/* where the others have their key */
	.each.made .left .name {
		padding-left: 40px;
	}
	.words {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.off {
		flex: none;
		margin-left: auto;
		font-size: 0.7rem;
		color: var(--faint);
	}
	.left .words {
		color: var(--faint);
	}
	.left .name > :global(svg) {
		opacity: 0.55;
	}
	.left .time {
		opacity: 0.28;
	}
	.lane > .time {
		padding: 3px 0;
	}
	.block :global(canvas) {
		position: relative;
	}
	.block.stale :global(canvas) {
		opacity: 0.6;
	}
	.lane :global(.wave) {
		--wave: var(--stem, var(--muted));
	}
	.block {
		position: absolute;
		inset-block: 3px;
		border-radius: 4px;
		background: var(--stem-fill);
		color: var(--stem);
		overflow: hidden;
	}
	/* clips that meet are two: a hair between them */
	.block::after {
		content: '';
		position: absolute;
		inset-block: 0;
		right: 0;
		width: 1px;
		background: var(--well);
	}
	.block.word {
		padding-left: 7px;
		background: var(--panel-2);
		font-family: var(--mono);
		font-size: 0.74rem;
		line-height: calc(var(--row) - 7px);
		color: var(--text);
		white-space: nowrap;
		text-overflow: ellipsis;
	}
	svg {
		display: block;
		position: absolute;
		inset: 3px 0;
		width: 100%;
		height: calc(100% - 6px);
	}
	path {
		fill: currentColor;
	}

	/* what has been mixed already is lit */
	.making ul .time {
		mask-image: linear-gradient(
			90deg,
			#000 var(--export-done),
			rgba(0, 0, 0, 0.26) var(--export-done)
		);
	}

	.whole {
		height: 76px;
		border-bottom: 1px solid var(--line-2);
		transition: height 0.3s var(--ease-out);
	}
	/* there is something to see now */
	.made .whole {
		height: clamp(108px, 19vh, 190px);
	}
	.each .whole,
	.each.made .whole {
		height: var(--row);
	}
	.whole .name {
		gap: 14px;
	}
	.each .whole .name {
		gap: 8px;
	}
	.whole > .time {
		padding: 10px 0;
	}
	.each .whole > .time {
		padding: 3px 0;
	}
	.whole :global(.wave) {
		--wave: #d4d3da;
	}
	.hint {
		position: absolute;
		inset: 0;
		display: grid;
		place-items: center;
		padding: 0 16px;
		font-size: 0.8rem;
		text-align: center;
		color: var(--faint);
	}
	/* the bounds of the sections run behind it */
	.hint span {
		position: relative;
		z-index: 1;
		padding: 2px 10px;
		background: var(--well);
	}
	.level {
		position: absolute;
		inset-block: 0;
		right: 0;
		width: var(--facts);
		display: flex;
		align-items: center;
		justify-content: flex-end;
		padding-right: 12px;
		border-left: 1px solid var(--line);
		background: var(--panel);
		font-family: var(--mono);
		font-size: 0.72rem;
		color: var(--muted);
	}

	.sr {
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip-path: inset(50%);
	}
	.bounds {
		position: absolute;
		top: 0;
		bottom: 0;
		left: var(--gutter);
		right: var(--facts);
		pointer-events: none;
	}
	.bounds i {
		position: absolute;
		top: 0;
		bottom: 0;
		width: 1px;
		background: rgba(255, 255, 255, 0.08);
	}
	.bounds i:first-child {
		display: none;
	}
	.bounds b {
		position: absolute;
		top: 26px;
		bottom: 0;
		width: 2px;
		margin-left: -1px;
		background: var(--signal);
	}
	@media (prefers-reduced-motion: reduce) {
		.map,
		.whole {
			transition: none;
		}
	}
</style>
