<!--
	The whole song's chords at once, and how chords are played everywhere in the tab: in what pattern
	and on what.
-->
<script lang="ts">
	import { songTexts } from '../../i18n/song';
	import { commonTexts } from '../../i18n/common';
	import { PATTERNS, type Pattern } from '../../audio/patterns';
	import { studio } from '../../state/studio.svelte';
	import Icon from '../kit/Icon.svelte';
	import Popover from '../kit/Popover.svelte';
	import Segmented from '../kit/Segmented.svelte';
	import { CHORD_SOUNDS } from '../../state/settings';
	import { hearChords, hearsSong, hearSong } from './desk.svelte';
	import { hasChords, placesOf } from './row';

	const { t } = songTexts;
	const { t: c } = commonTexts;
	let open = $state(false);
	const how = $derived(studio.setup.values.chords);
	const playing = $derived(hearsSong());
	const any = $derived(studio.project.sections.some((s) => hasChords(s.chords)));

	/** Another way to play is heard at once: on the first bars that have chords. */
	function tryIt() {
		const { sections, meter } = studio.project;
		const s = studio.view.section ?? sections.find((s) => hasChords(s.chords));
		if (!s) return;
		// the same name would stop what still plays
		studio.transport.stopPreview();
		hearChords(placesOf(s.chords, s.bars, meter).slice(0, 4), 'sample');
	}
</script>

<div class="play">
	<button type="button" class="hear" disabled={!any} onclick={hearSong}>
		<Icon name={playing ? 'stop' : 'play'} size={16} />{playing ? c('stop') : t('hear.song')}
	</button>
	<Popover label={t('hear.how')} bind:open align="end">
		{#snippet trigger(props)}
			<button
				type="button"
				class="sound"
				aria-label="{t('hear.how')}: {c(`instrument.${how.sound}`)}, {t(`pattern.${how.pattern}`)}"
				title={t('hear.how')}
				{...props}
			>
				<span>{c(`instrument.${how.sound}`)}</span><Icon name="down" size={14} />
			</button>
		{/snippet}
		<div class="how">
			<div>
				<p class="label">{t('hear.pattern')}</p>
				<Segmented
					label={t('hear.pattern')}
					options={PATTERNS.map((value) => ({ value, label: t(`pattern.${value}`) }))}
					value={how.pattern}
					stretch
					size="s"
					onchange={(pattern: Pattern) => {
						studio.transport.setChords({ pattern });
						tryIt();
					}}
				/>
			</div>
			<div>
				<p class="label">{t('hear.sound')}</p>
				<div class="sounds" role="radiogroup" aria-label={t('hear.sound')}>
					{#each CHORD_SOUNDS as sound (sound)}
						<label>
							<input
								type="radio"
								name="chord-sound"
								value={sound}
								checked={how.sound === sound}
								onchange={() => {
									studio.transport.setChords({ sound });
									tryIt();
								}}
							/>
							<span>{c(`instrument.${sound}`)}</span>
						</label>
					{/each}
				</div>
			</div>
		</div>
	</Popover>
</div>

<style>
	.play {
		display: flex;
		align-items: center;
		gap: 4px;
	}
	.hear {
		display: inline-flex;
		align-items: center;
		gap: 8px;
		height: var(--control);
		padding: 0 13px 0 10px;
		border-radius: var(--key-radius);
		font-size: 0.82rem;
		white-space: nowrap;
	}
	.sound {
		display: inline-flex;
		align-items: center;
		gap: 7px;
		height: var(--control);
		padding: 0 10px;
		border-color: transparent;
		border-radius: var(--key-radius);
		background: none;
		box-shadow: none;
		font-size: 0.82rem;
		font-weight: 500;
		white-space: nowrap;
		color: var(--muted);
	}
	.sound:hover:not(:disabled) {
		border-color: transparent;
		background: var(--panel-3);
		color: var(--text);
	}
	@media (max-width: 1240px) {
		.sound span {
			display: none;
		}
		.sound {
			padding: 0 7px;
		}
	}
	.how {
		display: grid;
		gap: 16px;
		width: 330px;
	}
	.label {
		margin-bottom: 7px;
	}
	.sounds {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 5px;
	}
	.sounds label {
		display: block;
		margin: 0;
		cursor: pointer;
	}
	.sounds input {
		position: absolute;
		opacity: 0;
	}
	.sounds span {
		display: block;
		padding: 7px 11px;
		border: 1px solid var(--line-2);
		border-radius: 8px;
		background: var(--bg-2);
		font-size: 0.82rem;
		font-weight: 500;
		color: var(--text);
	}
	.sounds label:hover span {
		border-color: #4a4a55;
	}
	.sounds input:checked + span {
		border-color: var(--signal);
		box-shadow: inset 0 0 0 1px var(--signal);
	}
	.sounds input:focus-visible + span {
		outline: 2px solid var(--signal);
		outline-offset: 2px;
	}
</style>
