<!-- How much one press makes, and what new songs start with. -->
<script lang="ts">
	import { fixed } from '../../../i18n/i18n.svelte';
	import { settingsTexts } from '../../i18n/settings';
	import {
		defaultStudioSettings,
		STRENGTH_RANGE,
		TAKES_RANGE,
		type StudioSettings
	} from '../../state/settings';
	import { studio } from '../../state/studio.svelte';
	import Slider from '../kit/Slider.svelte';
	import Stepper from '../kit/Stepper.svelte';
	import Group from './Group.svelte';
	import Row from './Row.svelte';
	import Toggle from './Toggle.svelte';

	const { t } = settingsTexts;
	const { setup } = studio;

	const { takes, strength, clean } = defaultStudioSettings();
	const now = $derived(setup.values);
	const same = (a: object, b: object) => JSON.stringify(a) === JSON.stringify(b);
	const changed = $derived(
		!same(now.takes, takes) || !same(now.strength, strength) || now.clean !== clean
	);

	const KINDS = ['song', 'sections', 'stem'] as const satisfies (keyof StudioSettings['takes'])[];
	const PULLS = ['style', 'lyrics'] as const;
	const text = (v: number) => fixed(v, 1);
</script>

<Group id="making" {changed} onreset={() => setup.set({ takes, strength, clean })}>
	<Row
		label={t('making.takes')}
		text="{t('making.takesText')} {t('making.stemText')}"
		words={KINDS.map((k) => t(`making.${k}`)).join(' ')}
		wide
	>
		<ul>
			{#each KINDS as kind (kind)}
				<li>
					<span>{t(`making.${kind}`)}</span>
					<Stepper
						label="{t('making.takes')}: {t(`making.${kind}`)}"
						value={now.takes[kind]}
						min={TAKES_RANGE[0]}
						max={TAKES_RANGE[1]}
						onchange={(n: number) => setup.set({ takes: { ...now.takes, [kind]: n } })}
					/>
				</li>
			{/each}
		</ul>
	</Row>
	<Row label={t('making.clean')} text={t('making.cleanText')} control="settings-clean">
		<Toggle
			id="settings-clean"
			checked={now.clean}
			onchange={(on: boolean) => setup.set({ clean: on })}
		/>
	</Row>
	<Row
		label={t('making.strength')}
		text={t('making.strengthText')}
		words="guidance cfg {t('making.style')} {t('making.lyrics')}"
		wide
	>
		<div class="two">
			{#each PULLS as pull (pull)}
				<Slider
					label={t(`making.${pull}`)}
					value={now.strength[pull]}
					min={STRENGTH_RANGE[pull][0]}
					max={STRENGTH_RANGE[pull][1]}
					step={0.1}
					rest={strength[pull]}
					{text}
					note={t(`making.${pull}Text`)}
					onchange={(v: number) => setup.set({ strength: { ...now.strength, [pull]: v } })}
				/>
			{/each}
		</div>
	</Row>
</Group>

<style>
	ul {
		display: grid;
		grid-template-columns: repeat(3, 1fr);
		gap: 1px;
		margin: 0;
		padding: 0;
		border: 1px solid var(--line);
		border-radius: 10px;
		background: var(--line);
		list-style: none;
		overflow: hidden;
	}
	li {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
		padding: 11px 12px 11px 14px;
		background: var(--bg-2);
		font-size: 0.86rem;
	}
	.two {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 20px 32px;
	}
	@container settings (max-width: 620px) {
		ul,
		.two {
			grid-template-columns: 1fr;
		}
	}
</style>
