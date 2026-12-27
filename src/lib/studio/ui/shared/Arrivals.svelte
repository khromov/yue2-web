<!-- The dialogs for files that come in (bring.svelte.ts), loaded with the first of them. -->
<script lang="ts">
	import { arrivals } from './bring.svelte';

	const arrival = $derived(arrivals.first);
</script>

{#key arrival}
	{#if arrival?.sound}
		{#await import('./FitFile.svelte') then { default: FitFile }}
			<FitFile brought={arrival.sound} onclose={() => arrivals.done(arrival)} />
		{/await}
	{:else if arrival?.midi}
		{#await import('./FitMidi.svelte') then { default: FitMidi }}
			<FitMidi midi={arrival.midi} onclose={() => arrivals.done(arrival)} />
		{/await}
	{/if}
{/key}
