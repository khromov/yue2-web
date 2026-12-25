<!--
	A group of settings: a faceplate with its name, its rows between hairlines, and the way back to the
	defaults where something in it is another way than they are. Not there while a search finds nothing
	in it.
-->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import { settingsTexts } from '../../i18n/settings';
	import { getFinder, groupName, setGroup, type GroupId } from './finder.svelte';

	let {
		id,
		changed = false,
		onreset,
		children
	}: {
		id: GroupId;
		/** Something here is not as it comes. */
		changed?: boolean;
		onreset?: () => void;
		children: Snippet;
	} = $props();

	const { t } = settingsTexts;
	const finder = getFinder();
	setGroup(() => id);
	const name = $derived(groupName(id));
	let heading: HTMLElement;

	function reset() {
		onreset?.();
		// the key goes away under the focus
		heading.focus({ preventScroll: true });
	}
</script>

<section id="settings-{id}" aria-labelledby="settings-{id}-name" hidden={!finder.showsGroup(id)}>
	<header>
		<!-- the list beside the page leads here, with the focus -->
		<h3 bind:this={heading} id="settings-{id}-name" tabindex="-1">{name}</h3>
		{#if changed && onreset}
			<button
				type="button"
				class="ghost small"
				aria-label={t('resetWhat', { what: name })}
				onclick={reset}
			>
				{t('reset')}
			</button>
		{/if}
	</header>
	<div class="plate">{@render children()}</div>
</section>

<style>
	section {
		scroll-margin-top: 20px;
	}
	header {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 16px;
		min-height: 32px;
		margin-bottom: 10px;
	}
	h3 {
		font-family: var(--display);
		font-size: 1.02rem;
		font-weight: 600;
		letter-spacing: -0.01em;
	}
	h3:focus {
		outline: none;
	}
	h3:focus-visible {
		outline: 2px solid var(--signal);
		outline-offset: 5px;
		border-radius: 3px;
	}
	.plate {
		border: 1px solid var(--line);
		border-radius: var(--desk-radius);
		background: var(--panel);
		box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.04);
	}
	/* hairlines between rows, also when the search has taken some away */
	.plate > :global(:not([hidden]) ~ .row:not([hidden])) {
		border-top: 1px solid var(--line);
	}
</style>
