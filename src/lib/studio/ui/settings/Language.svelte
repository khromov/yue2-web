<!-- The language of the whole app, as in the switch of the Quick song page. -->
<script lang="ts">
	import { detectedLocale, localeChoice, setLocale } from '../../../i18n/i18n.svelte';
	import { LOCALE_NAMES, LOCALES, type LocaleChoice } from '../../../i18n/locales';
	import { settingsTexts } from '../../i18n/settings';
	import Segmented from '../kit/Segmented.svelte';
	import Group from './Group.svelte';
	import Row from './Row.svelte';

	const { t } = settingsTexts;
	const options = $derived([
		{
			value: 'auto' as LocaleChoice,
			label: t('language.auto'),
			note: LOCALE_NAMES[detectedLocale()]
		},
		...LOCALES.map((l) => ({ value: l, label: LOCALE_NAMES[l] }))
	]);
</script>

<Group id="language" changed={localeChoice() !== 'auto'} onreset={() => setLocale('auto')}>
	<!-- its English name too, so that anybody finds the way back -->
	<Row
		label={t('language.label')}
		text={t('language.text')}
		words="Language {Object.values(LOCALE_NAMES).join(' ')}"
	>
		<Segmented label={t('language.label')} {options} bind:value={localeChoice, setLocale} />
	</Row>
</Group>
