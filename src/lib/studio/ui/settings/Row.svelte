<!--
	One setting: its name and what it does at the left, its control at the right, or below where it
	needs the width (`wide`). The search finds it by all its words, and by `words`, which are what
	people know it by elsewhere.
-->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import { getFinder, getGroup, type FindableRow } from './finder.svelte';

	let {
		label,
		text,
		words = '',
		control,
		wide = false,
		bare = false,
		children,
		more
	}: {
		label: string;
		/** What it does, in a sentence or two. */
		text?: string;
		words?: string;
		/** The id of the one control, for which `label` then is the label. */
		control?: string;
		wide?: boolean;
		/** The group's name says it already: only the text shows, under the control. */
		bare?: boolean;
		children?: Snippet;
		/** Under the text: a warning, a link. */
		more?: Snippet;
	} = $props();

	const finder = getFinder();
	const group = getGroup();
	const row: FindableRow = {
		get group() {
			return group();
		},
		get text() {
			return `${label} ${text ?? ''} ${words}`;
		}
	};
	$effect(() => finder.add(row));
</script>

<div class={['row', { wide, bare }]} hidden={!finder.shows(row)}>
	{#if !bare || text || more}
		<div class="say">
			{#if !bare}
				{#if control}<label for={control}>{label}</label>{:else}<h4>{label}</h4>{/if}
			{/if}
			{#if text}<p id={control && `${control}-text`}>{text}</p>{/if}
			{@render more?.()}
		</div>
	{/if}
	{#if children}<div class="control">{@render children()}</div>{/if}
</div>

<style>
	.row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12px 32px;
		margin: 0;
		padding: 16px 20px;
	}
	.row[hidden] {
		display: none;
	}
	.row.wide {
		flex-direction: column;
		align-items: stretch;
		justify-content: start;
		gap: 14px;
	}
	.row.bare {
		flex-direction: column-reverse;
		justify-content: end;
	}
	.say {
		flex: 1 1 260px;
		display: grid;
		gap: 3px;
		font-size: 0.82rem;
		line-height: 1.5;
		color: var(--muted);
	}
	.wide .say {
		flex: none;
	}
	h4,
	label {
		margin: 0;
		line-height: 1.35;
		font-size: 0.9rem;
		font-weight: 600;
		letter-spacing: 0;
		color: var(--text);
	}
	.say :global(p) {
		max-width: 62ch;
		text-wrap: pretty;
	}
	.control {
		flex: none;
		display: flex;
		align-items: center;
		justify-content: flex-end;
		gap: 10px;
		max-width: 100%;
	}
	.wide .control {
		display: block;
	}
	.control:empty {
		display: none;
	}
	@container settings (max-width: 620px) {
		.row:not(.wide) {
			flex-direction: column;
			align-items: stretch;
		}
		.say {
			flex: none;
		}
		.control {
			justify-content: flex-start;
			flex-wrap: wrap;
		}
	}
</style>
