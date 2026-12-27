<!--
	The keyboard shortcuts: those that work everywhere, the strip's, and those of the tab that is open. And the way
	back to the introduction, as this is where help is looked for.
-->
<script lang="ts">
	import { introTexts } from '../../i18n/intro';
	import { shellTexts } from '../../i18n/shell';
	import { voiceTexts } from '../../i18n/voice';
	import Dialog from '../kit/Dialog.svelte';
	import Shortcut from '../kit/Shortcut.svelte';
	import { frame, openIntro } from './frame.svelte';
	import { tabKeys, type KeyLine } from './tab-keys.svelte';

	const { t } = shellTexts;

	const everywhere: KeyLine[] = [
		{ keys: 'space', text: () => t('keys.play') },
		{ keys: 'home', text: () => t('keys.start') },
		{ keys: ['arrowleft', 'arrowright'], text: () => t('keys.bar') },
		{ keys: ['shift+arrowleft', 'shift+arrowright'], text: () => t('keys.section') },
		{ keys: 'l', text: () => t('keys.loop') },
		{ keys: 'k', text: () => t('keys.metronome') },
		{ keys: 'v', text: () => voiceTexts.t('keys.toggle') },
		{ keys: ['1', '2', '3', '4', '5'], text: () => t('keys.tabs') },
		{ keys: 'mod+z', text: () => t('keys.undo') },
		{ keys: 'mod+shift+z', text: () => t('keys.redo') },
		{ keys: 'escape', text: () => t('keys.none') },
		{ keys: '?', text: () => t('keys.help') }
	];
	const strip: KeyLine[] = [
		{ keys: ['arrowleft', 'arrowright'], text: () => t('keys.pick') },
		{ keys: ['shift+arrowleft', 'shift+arrowright'], text: () => t('keys.extend') },
		{ keys: ['alt+arrowleft', 'alt+arrowright'], text: () => t('keys.move') },
		{ keys: 'enter', text: () => t('keys.playIt') },
		{ keys: 'backspace', text: () => t('keys.delete') }
	];
</script>

{#snippet group(title: string, lines: readonly KeyLine[])}
	<section>
		<h3>{title}</h3>
		<dl>
			{#each lines as line, i (i)}
				<div>
					<dt>{line.text()}</dt>
					<dd>
						{#each [line.keys].flat() as keys, k (k)}<Shortcut {keys} />{/each}
					</dd>
				</div>
			{/each}
		</dl>
	</section>
{/snippet}

<Dialog bind:open={frame.keys} title={t('keys')} size="l">
	<div class="columns">
		<div>
			{@render group(t('keys.everywhere'), everywhere)}
			<button type="button" class="small" onclick={openIntro}>{introTexts.t('show')}</button>
		</div>
		<div>
			{@render group(t('keys.strip'), strip)}
			{#each tabKeys() as { tab, lines } (tab)}
				{@render group(t('keys.tab', { tab: t(`tab.${tab}`) }), lines)}
			{/each}
			<p>{t('keys.fields')}</p>
		</div>
	</div>
</Dialog>

<style>
	.columns {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		gap: 8px 36px;
	}
	h3 {
		padding-bottom: 8px;
		border-bottom: 1px solid var(--line-2);
	}
	section + section {
		margin-top: 20px;
	}
	dl {
		margin: 0;
	}
	dl div {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 16px;
		min-height: 36px;
		padding: 4px 0;
		border-bottom: 1px solid var(--line);
		line-height: 1.35;
	}
	dt {
		font-size: 0.86rem;
		color: var(--muted);
	}
	dd {
		display: flex;
		flex: none;
		gap: 6px;
		margin: 0;
	}
	p {
		margin-top: 18px;
		font-size: 0.8rem;
		color: var(--faint);
	}
	.small {
		margin-top: 18px;
	}
</style>
