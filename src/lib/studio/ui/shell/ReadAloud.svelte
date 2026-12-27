<!--
	The key that has the words read aloud where nobody sings them yet, and what opens from it: how, how
	loud, and what the first time brings with it.
-->
<script lang="ts">
	import { untrack } from 'svelte';
	import { formatBytes } from '../../../ui/format';
	import { commonTexts } from '../../i18n/common';
	import { voiceTexts } from '../../i18n/voice';
	import { VOICE_LEVELS, WAYS } from '../../state/settings';
	import { studio } from '../../state/studio.svelte';
	import { errorText } from '../../state/texts';
	import type { Way } from '../../voice/types';
	import Icon from '../kit/Icon.svelte';
	import IconButton from '../kit/IconButton.svelte';
	import { dbSpoken } from '../kit/level-text';
	import Popover from '../kit/Popover.svelte';
	import ProgressBar from '../kit/ProgressBar.svelte';
	import Segmented from '../kit/Segmented.svelte';
	import Slider from '../kit/Slider.svelte';
	import { toasts } from '../kit/toast-list.svelte';

	const { t } = voiceTexts;
	const { reader } = studio;
	let open = $state(false);

	const chosen = $derived(reader.on ? reader.way : 'off');
	const options = (['off', ...WAYS] as const).map((value) => ({
		value,
		get label() {
			return t(`way.${value}`);
		}
	}));
	const share = $derived(reader.progress && reader.progress.done / reader.progress.total);

	// there may be other lines by now, or files deleted in Settings
	$effect(() => {
		if (open) void reader.look();
	});
	// where nobody looks, a voice that can't be had would only be silence
	$effect(() => {
		const { problem } = reader;
		const told = open;
		untrack(() => {
			if (!problem || told) return toasts.drop('voice');
			toasts.show({
				tone: 'error',
				key: 'voice',
				text: () => errorText(problem),
				action: { label: () => commonTexts.t('tryAgain'), run: () => reader.retry() }
			});
		});
	});

	function choose(to: Way | 'off') {
		reader.set(to === 'off' ? { on: false } : { on: true, way: to });
	}
</script>

<Popover label={t('title')} align="end" bind:open>
	{#snippet trigger(props)}
		<span class="holder">
			<IconButton
				{...props}
				icon="read-aloud"
				label={t(reader.on ? 'on' : 'off')}
				shortcut="v"
				class={reader.on ? 'lit' : undefined}
			/>
			{#if share !== null}
				<span class="bar" aria-hidden="true"><span style:width="{share * 100}%"></span></span>
			{/if}
		</span>
	{/snippet}
	<div class="read">
		<h2>{t('title')}</h2>
		<Segmented label={t('title')} stretch {options} value={chosen} onchange={choose} />
		<p>{t(`about.${chosen}`)}</p>

		<div class="state" role="status">
			{#if reader.on && reader.problem}
				<p class="problem"><Icon name="error" size={16} />{errorText(reader.problem)}</p>
				<button type="button" class="small" onclick={() => reader.retry()}>
					{commonTexts.t('tryAgain')}
				</button>
				{#each reader.withoutLangs as lang (lang)}
					<p class="told">{t(`without.${lang}`)}</p>
				{/each}
			{/if}
			{#if reader.silence === 'no-words' || reader.silence === 'all-sung'}
				<p class="told">{t(`nothing.${reader.silence}`)}</p>
			{:else}
				{#if reader.on && reader.progress}
					<ProgressBar
						label={t(reader.progress.state === 'lost' ? 'lost' : 'downloading')}
						value={share}
						text={t('of', {
							done: formatBytes(reader.progress.done),
							size: formatBytes(reader.progress.total)
						})}
					/>
				{:else if reader.on && reader.loading}
					<ProgressBar label={t('loading')} value={null} text="" />
				{:else if !reader.on && reader.toCome}
					<p class="told">{t('first', { size: formatBytes(reader.toCome) })}</p>
				{/if}
				{#each reader.silentLangs as lang (lang)}
					<p class="told">{t(`silent.${lang}`)}</p>
				{/each}
			{/if}
		</div>

		<Slider
			label={t('volume')}
			value={reader.level}
			min={VOICE_LEVELS[0]}
			max={VOICE_LEVELS[1]}
			step={0.5}
			rest={0}
			text={dbSpoken}
			disabled={!reader.on}
			onchange={(level: number) => reader.set({ level })}
		/>
	</div>
</Popover>

<style>
	.holder {
		position: relative;
		display: inline-flex;
	}
	/* how far the download is, for whoever has closed the panel */
	.bar {
		position: absolute;
		right: 6px;
		bottom: 3px;
		left: 6px;
		height: 2px;
		border-radius: 1px;
		background: var(--line-2);
		pointer-events: none;
	}
	.bar span {
		display: block;
		height: 100%;
		border-radius: inherit;
		background: var(--signal);
	}
	.read {
		display: grid;
		gap: 12px;
		width: 312px;
	}
	h2 {
		margin: 0;
		font-size: 0.92rem;
		font-weight: 600;
	}
	p {
		margin: 0;
		font-size: 0.82rem;
		line-height: 1.5;
		color: var(--muted);
	}
	.state {
		display: grid;
		justify-items: start;
		gap: 8px;
	}
	/* empty it has no room, but is there for a screen reader to watch */
	.state:not(:has(*)) {
		display: contents;
	}
	.state :global(.progress) {
		width: 100%;
	}
	.told {
		color: var(--text);
	}
	.problem {
		display: flex;
		align-items: start;
		gap: 8px;
		color: var(--text);
	}
	.problem :global(svg) {
		flex: none;
		margin-top: 2px;
		color: var(--err);
	}
</style>
