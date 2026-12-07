<!--
	A rich message: its <b>, <em>, <code> and <sup> parts styled, its named slots rendered by the
	caller's snippets (each gets the slot's text: a link's words, or '' for <size/>).
-->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { RichPart } from './messages';

	let { parts, slots = {} }: { parts: RichPart[]; slots?: Record<string, Snippet<[string]>> } =
		$props();
</script>

{#each parts as p, i (i)}{#if p.tag === 'b'}<strong>{p.text}</strong>{:else if p.tag === 'em'}<em>
			{p.text}
		</em>{:else if p.tag === 'code'}<span class="mono">
			{p.text}
		</span>{:else if p.tag === 'sup'}<sup>
			{p.text}
		</sup>{:else if p.tag && slots[p.tag]}{@render slots[p.tag](p.text)}{:else}{p.text}{/if}{/each}
