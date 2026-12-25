<!-- What the licence of the Blood engine asks every page that offers it to show (blood.ts). -->
<script lang="ts">
	import Rich from '../../../i18n/Rich.svelte';
	import { settingsTexts } from '../../i18n/settings';
	import Out from './Out.svelte';
	import { BLOOD_SOURCE, RUACH } from './blood';

	const { rich } = settingsTexts;
</script>

{#snippet source(text: string)}<Out href={BLOOD_SOURCE} {text} />{/snippet}

<div class="credit">
	<p lang="en">
		{RUACH.text} ·
		<Out href={RUACH.link} text={RUACH.link} />
		· {RUACH.licence}
	</p>
	<p class="ours"><Rich parts={rich('blood.modified')} slots={{ source }} /></p>
</div>

<style>
	.credit {
		display: grid;
		gap: 6px;
		font-size: 0.84rem;
		line-height: 1.55;
	}
	p {
		max-width: 78ch;
		overflow-wrap: anywhere;
	}
	.ours {
		color: var(--muted);
	}
</style>
