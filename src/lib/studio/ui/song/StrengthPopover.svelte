<!--
	How closely the music keeps to the style and to the words: for the whole song, or, with `section`,
	for that one alone if it should differ.
-->
<script lang="ts">
	import { songTexts } from '../../i18n/song';
	import type { Section, Strength } from '../../model';
	import { STRENGTH_RANGE, USUAL_STRENGTH } from '../../state/settings';
	import { studio } from '../../state/studio.svelte';
	import Icon from '../kit/Icon.svelte';
	import IconButton from '../kit/IconButton.svelte';
	import Popover from '../kit/Popover.svelte';
	import Slider from '../kit/Slider.svelte';
	import { howStrong } from './strength';

	let { section, name }: { section?: Section; name?: string } = $props();

	const { t } = songTexts;
	let open = $state(false);
	const song = $derived(studio.project.strength);
	const own = $derived(section?.strength ?? null);
	const value = $derived(own ?? song);

	function set(change: Partial<Strength>) {
		if (section) studio.edits.setSectionStrength(section.id, { ...value, ...change });
		else studio.edits.setStrength(change);
	}

	const words = (which: keyof Strength) => (v: number) =>
		t(`strength.${howStrong(v, STRENGTH_RANGE[which], USUAL_STRENGTH[which])}`);
	const label = $derived(name ? t('strength.of', { name }) : t('strength.title'));
	const summary = $derived(
		howStrong(value.style, STRENGTH_RANGE.style, USUAL_STRENGTH.style) === 'usual' &&
			howStrong(value.lyrics, STRENGTH_RANGE.lyrics, USUAL_STRENGTH.lyrics) === 'usual'
			? t('strength.usual')
			: t('strength.both', {
					style: words('style')(value.style),
					lyrics: words('lyrics')(value.lyrics)
				})
	);
</script>

<Popover {label} bind:open align={section ? 'end' : 'start'} onclose={() => studio.edits.end()}>
	{#snippet trigger(props)}
		{#if section}
			<IconButton
				icon="dial"
				label={own ? t('strength.ownTip', { summary }) : label}
				pressed={own ? true : undefined}
				{...props}
			/>
		{:else}
			<button type="button" class="open" {...props}>
				<Icon name="dial" size={16} />{summary}
			</button>
		{/if}
	{/snippet}
	<div class="dials">
		<p class="what">{section ? t('strength.section', { name: name ?? '' }) : t('strength.text')}</p>
		{#each ['style', 'lyrics'] as const as which (which)}
			<Slider
				label={t(`strength.${which}`)}
				value={value[which]}
				min={STRENGTH_RANGE[which][0]}
				max={STRENGTH_RANGE[which][1]}
				step={0.1}
				rest={section ? song[which] : USUAL_STRENGTH[which]}
				text={words(which)}
				note={t(`strength.${which}Note`)}
				disabled={!studio.canEdit}
				oninput={(v: number) => set({ [which]: v })}
				onchange={() => studio.edits.end()}
			/>
		{/each}
		{#if section && own}
			<button
				type="button"
				class="small"
				onclick={() => studio.edits.setSectionStrength(section.id, null)}
			>
				{t('strength.asSong')}
			</button>
		{/if}
	</div>
</Popover>

<style>
	.open {
		display: inline-flex;
		align-items: center;
		gap: 8px;
		height: var(--control);
		padding: 0 11px;
		border-radius: var(--key-radius);
		background: var(--bg-2);
		box-shadow: none;
		font-size: 0.82rem;
		font-weight: 500;
		white-space: nowrap;
	}
	.open:hover:not(:disabled) {
		border-color: #45454f;
		background: var(--bg-2);
	}
	.open :global(svg) {
		color: var(--muted);
	}
	.dials {
		display: grid;
		gap: 16px;
		width: 290px;
	}
	.what {
		font-size: 0.82rem;
		line-height: 1.5;
		color: var(--muted);
	}
	.dials .small {
		justify-self: start;
	}
</style>
