<!-- The voices that read the words aloud: how it is on, and what of them is on this computer. -->
<script lang="ts">
	import { formatBytes } from '../../../ui/format';
	import { voiceTexts } from '../../i18n/voice';
	import { WAYS } from '../../state/settings';
	import { studio } from '../../state/studio.svelte';
	import { VOICE_IDS, voiceBytes, voiceFiles, VOICES, type VoiceId } from '../../voice/catalog';
	import type { Way } from '../../voice/types';
	import Segmented from '../kit/Segmented.svelte';
	import FileState from './FileState.svelte';
	import Licence from './Licence.svelte';
	import Row from './Row.svelte';
	import type { Shelf } from './shelf.svelte';

	let { shelf }: { shelf: Shelf } = $props();

	const { t } = voiceTexts;
	const { reader } = studio;
	const speaks = (id: VoiceId) => VOICES[id].langs.map((lang) => t(`settings.${lang}`)).join(', ');
</script>

<Row
	label={t('settings.label')}
	text={t('settings.text')}
	words="voice speech TTS lyrics {t('volume')} {VOICE_IDS.map((id) => VOICES[id].label).join(' ')}"
>
	{#snippet more()}
		<ul>
			{#each VOICE_IDS as id (id)}
				{@const { label, license, homepage, credits } = VOICES[id]}
				{@const here = shelf.of(voiceFiles(id))}
				<li>
					<div class="head">
						<span class="lang">{speaks(id)}</span>
						<span class="name mono">{label}</span>
						<span class="files">
							<span class="mono">{formatBytes(voiceBytes(id))}</span>
							<FileState name={label} {here} {shelf} />
						</span>
					</div>
					<Licence of={label} text={license} page={homepage} note={t(`settings.${credits}`)} />
				</li>
			{/each}
		</ul>
	{/snippet}
	<Segmented
		label={t('settings.label')}
		options={(['off', ...WAYS] as const).map((way) => ({ value: way, label: t(`way.${way}`) }))}
		value={reader.on ? reader.way : 'off'}
		onchange={(to: Way | 'off') => reader.set(to === 'off' ? { on: false } : { on: true, way: to })}
	/>
</Row>

<style>
	ul {
		display: grid;
		gap: 10px;
		max-width: 62ch;
		margin: 10px 0 0;
		padding: 0;
		list-style: none;
	}
	.head {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 4px 10px;
		font-size: 0.84rem;
	}
	.name {
		font-size: 0.76rem;
		color: var(--faint);
	}
	.files {
		display: inline-flex;
		align-items: center;
		gap: 10px;
		margin-left: auto;
		font-size: 0.78rem;
	}
</style>
