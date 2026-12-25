<!-- How many takes a press makes, and the press. The number is the one Settings has. -->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import { stemsTexts } from '../../i18n/stems';
	import { studio } from '../../state/studio.svelte';
	import Icon from '../kit/Icon.svelte';
	import Segmented from '../kit/Segmented.svelte';

	let {
		kind,
		why,
		primary = true,
		onmake,
		children
	}: {
		kind: 'song' | 'sections' | 'stem';
		/** Why it can't be made now, in words. */
		why: string | null;
		/** The one thing to press here. */
		primary?: boolean;
		onmake: () => void;
		/** On the button. */
		children: Snippet;
	} = $props();

	const { t } = stemsTexts;
	const { values } = $derived(studio.setup);
	const chosen = $derived(values.takes[kind]);
	const options = $derived(
		[...new Set([1, 2, 4, chosen])]
			.sort((a, b) => a - b)
			.map((value) => ({ value, label: String(value) }))
	);
</script>

<div class="takes">
	<div class="number">
		<span>{t('form.takes')}</span>
		<Segmented
			label={t('form.takes')}
			size="s"
			{options}
			value={chosen}
			onchange={(n: number) => studio.setup.set({ takes: { ...values.takes, [kind]: n } })}
		/>
	</div>
	<button
		type="button"
		class={{ primary }}
		disabled={why !== null}
		aria-describedby={why ? `why-${kind}` : undefined}
		onclick={onmake}
	>
		<Icon name="make" size={17} />
		{@render children()}
	</button>
	{#if why}<p id="why-{kind}">{why}</p>{/if}
</div>

<style>
	.takes {
		display: grid;
		gap: 10px;
	}
	.number {
		display: flex;
		align-items: center;
		justify-content: space-between;
		font-size: 0.8rem;
		font-weight: 600;
		color: var(--muted);
	}
	button {
		display: flex;
		align-items: center;
		justify-content: center;
		gap: 8px;
		min-height: 38px;
	}
	p {
		font-size: 0.78rem;
		color: var(--muted);
	}
</style>
