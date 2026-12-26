<!-- The keys of a shortcut, as this system writes them. Beside words: a hint, never the only way. -->
<script lang="ts">
	import { platform } from './platform.svelte';
	import { shortcutKeys } from './shortcuts';

	let { keys }: { /** "mod+shift+z", see shortcuts.ts */ keys: string } = $props();

	$effect(platform.look);
</script>

<span class="keys">
	{#each shortcutKeys(keys, platform.mac) as key, i (i)}<kbd>{key}</kbd>{/each}
</span>

<style>
	.keys {
		display: inline-flex;
		gap: 3px;
		vertical-align: middle;
	}
	kbd {
		min-width: 20px;
		padding: 0 5px;
		border: 1px solid var(--line-2);
		border-bottom-width: 2px;
		border-radius: 5px;
		background: var(--bg-2);
		color: var(--muted);
		font-family: var(--sans);
		font-size: 0.7rem;
		font-weight: 550;
		line-height: 1.55;
		text-align: center;
		white-space: nowrap;
	}
</style>
