<!--
	Song forms to begin from: a press fills the song with sections and chords, ready to be heard. Shown
	above the sheet while there is nothing on it, and in a dialog later.
-->
<script lang="ts">
	import { songTexts } from '../../i18n/song';
	import { commonTexts } from '../../i18n/common';
	import type { SectionKind } from '../../model';
	import { studio } from '../../state/studio.svelte';
	import { keyOf, relativeKey, type Mode } from '../../theory/keys';
	import Segmented from '../kit/Segmented.svelte';
	import { formatDuration } from '../../../ui/format';
	import { beatsPerBar, secondsPerBeat } from '../../model';
	import { desk } from './desk.svelte';
	import { FORM_IDS, FORMS, formSections, withForm, type FormId } from './forms';
	import { keyText } from './key-text';

	let { ondone }: { ondone?: () => void } = $props();

	const { t } = songTexts;
	const { t: c } = commonTexts;

	const own = $derived(keyOf(studio.project.key));
	let mode = $state<Mode | null>(null);
	const key = $derived(mode === null || mode === own.mode ? own : relativeKey(own));

	/** How full each part sounds, for the outline: a chorus stands out. */
	const HEIGHT: Record<SectionKind, number> = {
		intro: 0.4,
		verse: 0.62,
		'pre-chorus': 0.78,
		chorus: 1,
		'post-chorus': 0.9,
		bridge: 0.7,
		lead: 0.86,
		interlude: 0.46,
		outro: 0.34
	};
	const barsOf = (id: FormId) => FORMS[id].reduce((sum, [, bars]) => sum + bars, 0);
	const lengthOf = (id: FormId) =>
		formatDuration(
			barsOf(id) * beatsPerBar(studio.project.meter) * secondsPerBeat(studio.project.tempo)
		);

	function take(id: FormId) {
		const sections = formSections(id, key, studio.project.meter, desk.formSeed);
		if (!studio.edit('section.add', (p) => withForm(p, sections, key.name))) return;
		// the next one has other chords
		desk.formSeed += 1;
		studio.transport.seek(0);
		ondone?.();
	}
</script>

<div class="mode">
	<Segmented
		label={t('key.mode')}
		options={[
			{ value: 'major', label: t('form.bright') },
			{ value: 'minor', label: t('form.dark') }
		]}
		value={key.mode}
		disabled={!studio.canEdit}
		onchange={(m: Mode) => (mode = m)}
	/>
	<span>{keyText(key)}</span>
</div>
<ul class="forms">
	{#each FORM_IDS as id (id)}
		<li>
			<button type="button" disabled={!studio.canEdit} onclick={() => take(id)}>
				<span class="outline" aria-hidden="true">
					{#each FORMS[id] as [kind, bars], i (i)}
						<i class={kind} style:flex-grow={bars} style:height="{HEIGHT[kind] * 100}%"></i>
					{/each}
				</span>
				<strong>{t(`form.${id}`)}</strong>
				<span class="what">{t(`form.${id}Text`)}</span>
				<span class="length">{c('bars', { count: barsOf(id) })} · {lengthOf(id)}</span>
			</button>
		</li>
	{/each}
</ul>

<style>
	.mode {
		display: flex;
		align-items: center;
		gap: 12px;
		font-size: 0.82rem;
		color: var(--muted);
	}
	.forms {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(max(170px, 30%), 1fr));
		gap: 10px;
		margin: 14px 0 0;
		padding: 0;
		list-style: none;
	}
	li {
		display: grid;
	}
	button {
		display: grid;
		grid-template-rows: auto auto 1fr auto;
		gap: 3px;
		padding: 14px 14px 12px;
		border-color: var(--line);
		border-radius: 11px;
		background: var(--panel-2);
		box-shadow: none;
		text-align: left;
	}
	button:hover:not(:disabled) {
		border-color: var(--line-2);
		background: var(--panel-3);
	}
	.outline {
		display: flex;
		align-items: flex-end;
		gap: 2px;
		height: 40px;
		margin-bottom: 11px;
	}
	.outline i {
		border-radius: 3px;
		background: #55555f;
		transition: background 0.15s;
	}
	.outline .chorus {
		background: #a9a8b2;
	}
	button:hover:not(:disabled) .outline i {
		background: var(--muted);
	}
	button:hover:not(:disabled) .outline .chorus {
		background: var(--signal);
	}
	strong {
		font-size: 0.92rem;
		font-weight: 640;
	}
	.what {
		font-size: 0.79rem;
		font-weight: 450;
		line-height: 1.45;
		color: var(--muted);
	}
	.length {
		margin-top: 7px;
		font-family: var(--mono);
		font-size: 0.72rem;
		font-weight: 450;
		color: var(--faint);
	}
</style>
