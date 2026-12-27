<!-- What takes a song apart, and what writes down the notes of a recording: here, or on the server. -->
<script lang="ts">
	import { formatBytes } from '../../../ui/format';
	import { commonTexts } from '../../i18n/common';
	import { settingsTexts } from '../../i18n/settings';
	import { SPLITTER_IDS, SPLITTERS, splitterFile, type SplitterId } from '../../separation/catalog';
	import { NATIVE_SPLITTERS } from '../../separation/native';
	import { studio } from '../../state/studio.svelte';
	import { defaultStudioSettings } from '../../state/settings';
	import Icon from '../kit/Icon.svelte';
	import StemName from '../kit/StemName.svelte';
	import Choice from './Choice.svelte';
	import Group from './Group.svelte';
	import Licence from './Licence.svelte';
	import Row from './Row.svelte';
	import { splitterFiles } from './shelf';
	import type { Shelf } from './shelf.svelte';

	let { shelf }: { shelf: Shelf } = $props();

	const { t } = settingsTexts;
	const { setup } = studio;
	const { splitter: usual } = defaultStudioSettings();

	/** static/studio/swift-f0/SOURCE.txt */
	const FINDER = { bytes: 135090, page: 'https://github.com/lars76/swift-f0' };
	const stems = (id: SplitterId) =>
		SPLITTERS[id].stems.map((kind) => commonTexts.t(`stem.${kind}`)).join(' ');
</script>

<Group
	id="stems"
	changed={setup.values.splitter !== usual}
	onreset={() => setup.set({ splitter: usual })}
>
	<Row
		label={t('stems.splitter')}
		text={t(setup.splitsThere ? 'stems.splitterThere' : 'stems.splitterText')}
		words="HTDemucs Demucs BS-RoFormer separation {stems('bs-roformer-sw')}"
		wide
	>
		<div class="list" role="radiogroup" aria-label={t('stems.splitter')}>
			{#each setup.splitsThere ? (setup.server?.splitters ?? []) : SPLITTER_IDS as id (id)}
				{@const model = SPLITTERS[id]}
				<Choice
					group="settings-splitter"
					value={id}
					chosen={setup.splitter === id}
					title={t(`stems.${id}`)}
					file={model.label}
					text={setup.splitsThere && id === 'bs-roformer-sw'
						? t('stems.bs-roformer-swThere')
						: t(`stems.${id}Text`)}
					bytes={(setup.splitsThere && NATIVE_SPLITTERS[id]?.size) ||
						splitterFile(model, setup.halfFloats).size}
					away={setup.splitsThere}
					here={shelf.of(...splitterFiles(id))}
					{shelf}
					onchoose={(splitter: SplitterId) => setup.set({ splitter })}
				>
					{#snippet beside()}<span class="name mono">{model.label}</span>{/snippet}
					<ul>
						{#each model.stems as kind (kind)}<li><StemName {kind} size={15} /></li>{/each}
					</ul>
					<Licence of={model.label} text={model.license} page={model.homepage} />
				</Choice>
			{/each}
		</div>
	</Row>

	<Row
		label={t('stems.finder')}
		text={t(setup.hearsAt === null ? 'stems.finderText' : 'stems.finderAway')}
		words="SwiftF0 pitch MIDI {t('group.stems')}"
	>
		{#snippet more()}
			<div class="finder">
				<Licence of="SwiftF0" text="MIT" page={FINDER.page} note={t('stems.finderLicence')} />
			</div>
		{/snippet}
		<div class="there">
			<span class="mono">{formatBytes(FINDER.bytes)}</span>
			<span class="state"><Icon name="check" size={14} />{t('stems.finderThere')}</span>
		</div>
	</Row>
</Group>

<style>
	.list {
		display: grid;
		gap: 8px;
	}
	.name {
		font-size: 0.76rem;
		color: var(--faint);
	}
	ul {
		display: flex;
		flex-wrap: wrap;
		gap: 4px 16px;
		margin: 2px 0 4px;
		padding: 0;
		font-size: 0.8rem;
		list-style: none;
	}
	.finder {
		max-width: 62ch;
		margin-top: 3px;
	}
	.there {
		display: grid;
		justify-items: end;
		gap: 5px;
		font-size: 0.82rem;
	}
	.state {
		display: inline-flex;
		align-items: center;
		gap: 5px;
		font-size: 0.78rem;
	}
	@container settings (max-width: 620px) {
		.there {
			justify-items: start;
		}
	}
</style>
