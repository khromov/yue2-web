<!--
	Says that the server's own engine does not do on its graphics card, so that another one makes the music. It comes up
	when a song begins on it, once a visit; Settings goes on saying it.
-->
<script lang="ts" module>
	/** What was told of on this visit: a window that gets narrow takes the studio away, and back when it is wide again. */
	let told = '';
</script>

<script lang="ts">
	import { untrack } from 'svelte';
	import Rich from '../../../i18n/Rich.svelte';
	import type { EngineFallback } from '../../../yue2/pipeline';
	import { shellTexts } from '../../i18n/shell';
	import { studio } from '../../state/studio.svelte';
	import Dialog from '../kit/Dialog.svelte';
	import { BLOOD_FALLBACK } from '../settings/blood';
	import Out from '../settings/Out.svelte';

	const { t, rich } = shellTexts;

	let open = $state(false);
	let shown = $state.raw<EngineFallback | null>(null);

	$effect(() => {
		const { fallback: now, place } = studio.setup;
		// where songs are made in this browser it is nobody's concern
		if (!now || place !== 'server') return;
		const key = `${now.why} ${now.engine} ${now.detail}`;
		if (key === told) return;
		told = key;
		untrack(() => {
			shown = now;
			open = true;
		});
	});
</script>

{#snippet help(text: string)}<Out href={BLOOD_FALLBACK} {text} />{/snippet}

{#if shown}
	<Dialog bind:open title={t(shown.engine === 'cpp' ? 'fallback.title' : 'fallback.titleOwn')}>
		<div class="text">
			<p>{t(shown.why === 'self-test' ? 'fallback.selfTest' : 'fallback.gpu')}</p>
			<p>{t(shown.engine === 'cpp' ? 'fallback.cpp' : 'fallback.missing')}</p>
			<p class="found">{t('fallback.found')} <code lang="en">{shown.detail}</code></p>
			<p><Rich parts={rich('fallback.more')} slots={{ help }} /></p>
		</div>
		{#snippet actions()}
			<button type="button" class="primary" onclick={() => (open = false)}>
				{t('fallback.ok')}
			</button>
		{/snippet}
	</Dialog>
{/if}

<style>
	.text {
		display: grid;
		gap: 12px;
		line-height: 1.55;
		color: var(--muted);
		text-wrap: pretty;
	}
	.found {
		font-size: 0.84rem;
	}
	code {
		font-family: var(--mono);
		font-size: 0.8rem;
		color: var(--text);
		overflow-wrap: anywhere;
	}
</style>
