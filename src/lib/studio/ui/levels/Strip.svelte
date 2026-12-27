<!--
	One track of the desk, from top to bottom: whose it is, left and right, mute and solo, its fader
	beside its meter, the level in figures, and under the line its own level in the section shown (or
	in all of them). Its rows are those of the desk (Levels.svelte), so that everything lines up.

	With the focus on a strip, M and S are its keys, and a digit on its fader begins to type the level.
-->
<script lang="ts">
	import { levelsTexts } from '../../i18n/levels';
	import type { Project, Track } from '../../model';
	import { GAIN_RANGE, LEVEL_RANGE } from '../../state/edits';
	import { studio } from '../../state/studio.svelte';
	import Fader from '../kit/Fader.svelte';
	import Icon from '../kit/Icon.svelte';
	import IconButton from '../kit/IconButton.svelte';
	import Knob from '../kit/Knob.svelte';
	import { panShort, panSpoken } from '../kit/level-text';
	import LevelMeter from '../kit/LevelMeter.svelte';
	import { matches, typesIn } from '../kit/shortcuts';
	import { platform } from '../kit/platform.svelte';
	import { stemIcon } from '../kit/stems';
	import { levelAfterKey } from '../kit/taper';
	import { isHeard, placeOf, setOffset, type Place } from './balance';
	import BalanceBar from './BalanceBar.svelte';
	import { offsetAfterKey } from './db';
	import DbField from './DbField.svelte';
	import { desk } from './desk.svelte';
	import { besideFader } from './ladder';

	let {
		track,
		name,
		project,
		sections,
		sectionId,
		disabled
	}: {
		track: Track;
		/** Its own, or its kind's. */
		name: string;
		/** As it is shown: "Before" has other levels. */
		project: Project;
		/** Of the rows under the line. */
		sections: readonly { id: string; name: string }[];
		/** The one that is chosen. */
		sectionId: string | null;
		disabled: boolean;
	} = $props();

	const { t } = levelsTexts;
	const { edits, transport, view } = studio;

	let level = $state<HTMLInputElement>();
	const heard = $derived(isHeard(track, project.tracks));
	const sounds = $derived(desk.sounds(track.id));
	const balance = $derived(desk.balance.tracks[track.id]);

	/** Where a section's own level rests: 0, or what makes a part made alone fit in. */
	function restOf(place: Extract<Place, { type: 'own' }>): number {
		const clip = track.clips.find((c) => c.id === place.clipIds[0]);
		return clip ? desk.loudness.madeGain(project, clip) : 0;
	}

	const setHere = (place: Extract<Place, { type: 'own' }>, db: number) =>
		studio.edit('clip.gain', (p) => setOffset(p, place, db), `gain ${place.clipIds[0]}`);

	function key(e: KeyboardEvent) {
		if (disabled || e.defaultPrevented) return;
		if (typesIn(e.target)) return;
		if (matches(e, 'm', platform.mac)) edits.setMute(track.id, !track.mute);
		else if (matches(e, 's', platform.mac)) edits.setSolo(track.id, !track.solo);
		else if (/^[\d.,+−-]$/.test(e.key) && !e.metaKey && !e.ctrlKey && !e.altKey) {
			// the field has the focus before the key arrives: it is the first that is typed
			level?.focus();
			e.stopPropagation();
			return;
		} else return;
		// nobody else's: the studio has keys of its own
		e.preventDefault();
		e.stopPropagation();
	}
</script>

<!-- keys and steps of what is in it -->
<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<div
	class={['strip', { silent: !heard, chosen: view.trackId === track.id }]}
	role="group"
	aria-label={track.mute
		? t('strip.muted', { name })
		: heard
			? name
			: t('strip.notHeard', { name })}
	data-stem={track.kind}
	onkeydown={key}
	onfocusin={() => view.selectTrack(track.id)}
	onfocusout={() => edits.end()}
	onpointerdown={() => view.selectTrack(track.id)}
	onpointerup={() => edits.end()}
>
	<div class="head">
		<Icon name={stemIcon(track.kind)} size={20} />
		<!-- two lines, or two tracks of a kind have the same name: "Backing vocals, high" and "…, low" -->
		<textarea
			class="name"
			rows="2"
			value={track.name}
			placeholder={name}
			aria-label={t('strip.name', { name })}
			title={name}
			maxlength="60"
			autocomplete="off"
			spellcheck="false"
			disabled={!studio.canEdit}
			oninput={(e) => edits.setTrackName(track.id, e.currentTarget.value)}
			onkeydown={(e) => {
				if (e.key !== 'Enter') return;
				e.preventDefault();
				e.currentTarget.blur();
			}}></textarea>
	</div>

	<div class="pan">
		<Knob
			label={t('strip.pan', { name })}
			value={track.pan}
			spoken={panSpoken}
			short={panShort}
			{disabled}
			oninput={(pan: number) => edits.setPan(track.id, pan)}
		/>
	</div>

	<div class="keys">
		<IconButton
			label={t('strip.mute', { name })}
			face
			tone="quiet"
			pressed={track.mute}
			shortcut="m"
			{disabled}
			onclick={() => edits.setMute(track.id, !track.mute)}
		>
			M
		</IconButton>
		<IconButton
			label={t('strip.solo', { name })}
			face
			pressed={track.solo}
			shortcut="s"
			{disabled}
			onclick={() => edits.setSolo(track.id, !track.solo)}
		>
			S
		</IconButton>
	</div>

	<div class="pair">
		<Fader
			label={t('strip.level', { name })}
			value={track.level}
			readout={false}
			{disabled}
			oninput={(db: number) => edits.setLevel(track.id, db)}
		/>
		<div class="ladder">
			<LevelMeter read={() => besideFader(transport.level(track.id))} running={transport.playing} />
		</div>
	</div>

	<div class="figures">
		<DbField
			bind:element={level}
			label={t('strip.typed', { name })}
			value={track.level}
			range={LEVEL_RANGE}
			step={(db: number, k: string, fine: boolean) => levelAfterKey(db, k, fine, 0)}
			{disabled}
			onset={(db: number) => edits.setLevel(track.id, db)}
			onend={() => edits.end()}
		/>
	</div>

	{#each sections as section (section.id)}
		{@const place = placeOf(track, section.id, desk.pieces)}
		{@const texts = { name, section: section.name }}
		{#if !desk.allSections}
			<div class="cell gauge">
				{#if place.type === 'own'}
					<BalanceBar
						label={t('section.level', texts)}
						here={balance?.sections[section.id] ?? null}
						whole={balance?.whole ?? null}
						value={place.gain}
						rest={restOf(place)}
						dim={!heard}
						{disabled}
						onset={(db: number) => setHere(place, db)}
						onend={() => edits.end()}
					/>
				{:else}
					<BalanceBar
						label={t('section.level', texts)}
						here={balance?.sections[section.id] ?? null}
						whole={balance?.whole ?? null}
						dim={!heard}
					/>
				{/if}
			</div>
		{/if}
		<div class={['cell own', { slim: desk.allSections, here: section.id === sectionId }]}>
			{#if place.type === 'own'}
				<DbField
					label={t('section.typed', texts)}
					value={place.gain}
					range={GAIN_RANGE}
					rest={restOf(place)}
					title={restOf(place) ? t('section.matched') : undefined}
					step={(db: number, k: string, fine: boolean) =>
						offsetAfterKey(db, k, fine, restOf(place))}
					quiet={desk.allSections}
					{disabled}
					onset={(db: number) => setHere(place, db)}
					onend={() => edits.end()}
				/>
			{:else if place.type === 'shared'}
				<IconButton
					icon="scissors"
					size={desk.allSections ? 's' : 'm'}
					label={t('section.cut', { name })}
					{disabled}
					onclick={() => edits.cutAtSections(place.clipId)}
				/>
			{:else}
				<span class="nothing" title={t('section.none', { name })}>
					<span aria-hidden="true">–</span><span class="sr-only">
						{t('section.none', { name })}
					</span>
				</span>
			{/if}
		</div>
	{/each}
	{#if !sections.length}<div class="cell gauge"></div>
		<div class="cell own"></div>{/if}
	{#if !sounds}<span class="sr-only">{t('strip.noSound')}</span>{/if}
</div>

<style>
	.strip {
		--plate: linear-gradient(180deg, #17171b 0%, var(--panel) 120px);
		position: relative;
		display: grid;
		grid-row: 1 / -1;
		grid-template-rows: subgrid;
		justify-items: center;
		min-width: 0;
		border-right: 1px solid var(--line);
		background: var(--plate);
	}
	/* the lane's edge, lying */
	.strip::before {
		content: '';
		position: absolute;
		inset: 0 0 auto;
		height: 3px;
		background: var(--stem);
	}
	.chosen {
		--plate: linear-gradient(180deg, #212127 0%, #19191e 120px);
	}
	.silent::before {
		opacity: 0.35;
	}

	.head {
		display: grid;
		justify-items: center;
		align-content: start;
		gap: 5px;
		width: 100%;
		padding: 14px 5px 0;
	}
	.head > :global(svg) {
		color: var(--stem);
	}
	.silent .head > :global(svg) {
		opacity: 0.5;
	}
	textarea.name {
		height: 36px;
		min-height: 0;
		padding: 2px 4px;
		overflow: hidden;
		resize: none;
		border-color: transparent;
		border-radius: 6px;
		background: transparent;
		box-shadow: none;
		font-size: 0.78rem;
		font-weight: 600;
		line-height: 15px;
		text-align: center;
		text-wrap: balance;
		color: var(--text);
	}
	.name::placeholder {
		color: var(--text);
		opacity: 1;
	}
	.silent .name,
	.silent .name::placeholder {
		color: var(--muted);
	}
	textarea.name:focus {
		border-color: var(--signal);
		background: var(--well);
	}
	textarea.name:focus::placeholder {
		color: var(--faint);
	}
	textarea.name:disabled {
		opacity: 1;
		cursor: default;
	}

	.pan {
		padding-top: 8px;
	}
	.keys {
		display: flex;
		gap: 6px;
		padding-top: 10px;
	}
	.keys > :global(.key) {
		min-width: 38px;
	}

	.pair {
		display: flex;
		gap: 6px;
		min-height: 0;
		padding-top: 6px;
	}
	/* the meter reaches as far as the fader's slot */
	.ladder {
		padding: 7px 0;
	}
	.figures {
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
		padding: 12px 12px 0;
		border-top: 1px solid var(--line-2);
		background: var(--bg-2);
	}
	.own {
		padding: 6px 12px 12px;
		background: var(--bg-2);
	}
	.own.slim {
		height: 33px;
		padding: 0 10px;
		border-top: 1px solid var(--line);
	}
	.own.slim.here {
		background: var(--panel-2);
	}
	.nothing {
		display: grid;
		place-items: center;
		height: 28px;
		font-family: var(--mono);
		font-size: 0.78rem;
		color: var(--faint);
	}
</style>
