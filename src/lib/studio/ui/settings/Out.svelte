<!-- A link to somebody else's page, in a tab of its own: this one may be at work. -->
<script lang="ts">
	import type { Snippet } from 'svelte';

	let {
		href,
		text,
		label,
		children
	}: {
		href: string;
		text?: string;
		/** Its name for screen readers, where the words alone don't say whose page it is. */
		label?: string;
		children?: Snippet;
	} = $props();
</script>

<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- external page -->
<a {href} aria-label={label} target="_blank" rel="noreferrer">{text}{@render children?.()}</a>

<style>
	a {
		color: inherit;
		overflow-wrap: anywhere;
	}
	a:hover {
		color: var(--text);
	}
</style>
