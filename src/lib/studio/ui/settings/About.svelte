<!-- Whose work this is, and under what terms. The models' licences stand beside the models. -->
<script lang="ts">
	import { asset } from '$app/paths';
	import SiteFooter from '../../../../routes/SiteFooter.svelte';
	import Rich from '../../../i18n/Rich.svelte';
	import { introTexts } from '../../i18n/intro';
	import { settingsTexts } from '../../i18n/settings';
	import { studio } from '../../state/studio.svelte';
	import { openIntro } from '../shell/frame.svelte';
	import { SOURCE_LINK } from './blood';
	import Group from './Group.svelte';
	import Out from './Out.svelte';
	import Row from './Row.svelte';
	import RuachCredit from './RuachCredit.svelte';

	const { t, rich } = settingsTexts;

	/** The packages' own fields say the licences; the splitters' and the finder's are above. */
	const WORKS = [
		{ name: 'HTDemucs', does: 'about.htdemucs', page: 'https://github.com/adefossez/demucs' },
		{
			name: 'BS-RoFormer SW',
			does: 'about.roformer',
			page: 'https://huggingface.co/enerjazzer/BS-ROFO-SW-Fixed'
		},
		{
			name: 'SwiftF0',
			does: 'about.swiftf0',
			page: asset('studio/swift-f0/SOURCE.txt'),
			licence: 'MIT'
		},
		{
			name: 'Signalsmith Stretch',
			does: 'about.stretch',
			page: 'https://signalsmith-audio.co.uk/code/stretch/',
			licence: 'MIT'
		},
		{
			name: 'tiny-voca',
			does: 'about.tinyvoca',
			page: 'https://huggingface.co/n4ze3m/tiny-voca',
			licence: 'Apache-2.0'
		},
		{
			name: 'CMU Pronouncing Dictionary',
			does: 'about.cmudict',
			page: asset('licenses/cmudict/LICENSE.txt'),
			licence: 'BSD'
		},
		{
			name: 'liltts',
			does: 'about.liltts',
			page: 'https://huggingface.co/skypro1111/liltts',
			licence: 'MIT'
		},
		{
			name: 'Ukrainian Emotional Dataset (skypro1111)',
			does: 'about.dataset',
			page: 'https://huggingface.co/datasets/skypro1111/ukrainian_emotional_dataset',
			licence: 'CC BY 4.0'
		},
		{
			name: 'ukrainian-word-stress',
			does: 'about.wordstress',
			page: 'https://github.com/lang-uk/ukrainian-word-stress',
			licence: 'MIT'
		},
		{
			name: 'ONNX Runtime Web',
			does: 'about.onnx',
			page: 'https://github.com/microsoft/onnxruntime',
			licence: 'MIT'
		},
		{
			name: 'Unbounded, Geist, Geist Mono, Doto',
			does: 'about.fonts',
			page: 'https://fontsource.org',
			licence: 'SIL OFL 1.1'
		},
		{ name: 'Svelte', does: 'about.svelte', page: 'https://svelte.dev', licence: 'MIT' }
	] as const;
</script>

{#snippet source(text: string)}<Out href={SOURCE_LINK} {text} />{/snippet}

<Group id="about">
	<Row label={t('about.intro')} text={t('about.introText')} words="introduction tour help">
		<button type="button" class="small" onclick={openIntro}>{introTexts.t('show')}</button>
	</Row>
	{#if studio.setup.server?.engine === 'blood'}
		<Row label="Blood" words="Ruach Studio AGPL" wide><RuachCredit /></Row>
	{/if}
	<Row
		label={t('about.made')}
		text={t('about.madeText')}
		words="credits licence open source {WORKS.map((w) => w.name).join(' ')}"
		wide
	>
		<ul>
			{#each WORKS as work (work.name)}
				<li>
					<Out href={work.page} text={work.name} />
					<span>{t(work.does)}</span>
					<span class="licence">{'licence' in work ? work.licence : t('about.see')}</span>
				</li>
			{/each}
		</ul>
	</Row>
	<Row label={t('about.licences')} words="MIT GitHub commit LAME MP3 yue2.cpp" wide>
		<div class="legal">
			<p><Rich parts={rich('about.source')} slots={{ source }} /></p>
			<SiteFooter local={studio.setup.place === 'browser' || !!studio.setup.server?.local} />
		</div>
	</Row>
</Group>

<style>
	ul {
		display: grid;
		margin: 0;
		padding: 0;
		font-size: 0.82rem;
		list-style: none;
	}
	li {
		display: grid;
		grid-template-columns: 1.1fr 1.2fr auto;
		gap: 16px;
		padding: 7px 0;
		border-top: 1px solid var(--line);
		color: var(--muted);
	}
	li:first-child {
		border-top: 0;
	}
	.licence {
		min-width: 90px;
		text-align: right;
		color: var(--faint);
	}
	.legal {
		font-size: 0.82rem;
		line-height: 1.55;
		color: var(--muted);
	}
	.legal :global(footer) {
		margin-top: 6px;
		padding-top: 0;
		border-top: 0;
		line-height: 1.6;
	}
	@container settings (max-width: 620px) {
		li {
			grid-template-columns: 1fr auto;
			gap: 2px 16px;
		}
		li span:not(.licence) {
			grid-row: 2;
		}
	}
</style>
