<!--
	One of a few models or files to choose from, as a line: the mark, its name with what is worth
	knowing beside it, its size and whether it is here. Below it what it does and its licence.
-->
<script lang="ts" generics="T extends string">
	import type { Snippet } from 'svelte';
	import { formatBytes } from '../../../ui/format';
	import FileState from './FileState.svelte';
	import Radio from './Radio.svelte';
	import type { Presence } from './shelf';
	import type { Shelf } from './shelf.svelte';

	let {
		group,
		value,
		chosen,
		title,
		file = title,
		mono = false,
		text,
		bytes,
		here,
		shelf,
		away = false,
		needed = true,
		why,
		beside,
		children,
		onchoose
	}: {
		/** The name the choices of one kind share. */
		group: string;
		value: T;
		chosen: boolean;
		title: string;
		/** What the file is called when it is to be deleted, if not that. */
		file?: string;
		/** The name is a file's: data. */
		mono?: boolean;
		text?: string;
		bytes: number;
		here: Presence | null;
		shelf: Shelf;
		/** The file is a server's: whether this browser has it is no matter. */
		away?: boolean;
		needed?: boolean;
		/** Why it can't be chosen. */
		why?: string | false;
		beside?: Snippet;
		children?: Snippet;
		onchoose: (value: T) => void;
	} = $props();

	const id = $props.id();
</script>

<div class={['choice', { chosen, off: !!why }]}>
	<Radio
		{id}
		name={group}
		{value}
		checked={chosen}
		disabled={!!why}
		cover
		describedby={text || why ? `${id}-text` : undefined}
		onchoose={() => onchoose(value)}
	/>
	<div class="what">
		<div class="head">
			<label for={id} class={{ mono }}>{title}</label>
			{@render beside?.()}
		</div>
		{#if text || why}<p id="{id}-text">{why || text}</p>{/if}
		{@render children?.()}
	</div>
	<div class="files">
		<span class="size">{formatBytes(!away && here?.state === 'there' ? here.have : bytes)}</span>
		{#if !away}<span class="here"><FileState name={file} {here} {shelf} {needed} /></span>{/if}
	</div>
</div>

<style>
	.choice {
		position: relative;
		display: grid;
		grid-template-columns: auto 1fr auto;
		gap: 2px 14px;
		padding: 13px 12px 13px 14px;
		border: 1px solid var(--line);
		border-radius: 10px;
		background: var(--bg-2);
		transition: border-color 0.15s;
	}
	.choice:hover:not(.off) {
		border-color: var(--line-2);
	}
	.choice.chosen {
		border-color: var(--signal-line);
	}
	.off label {
		cursor: not-allowed;
	}
	.what {
		display: grid;
		gap: 4px;
		min-width: 0;
	}
	.head {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 4px 10px;
		min-height: 22px;
	}
	label {
		margin: 0;
		font-size: 0.9rem;
		font-weight: 600;
		letter-spacing: 0;
		color: var(--text);
		cursor: pointer;
	}
	label.mono {
		font-size: 0.86rem;
	}
	.off label,
	.off .size {
		color: var(--faint);
	}
	p {
		max-width: 62ch;
		font-size: 0.82rem;
		line-height: 1.5;
		color: var(--muted);
		text-wrap: pretty;
	}
	.files {
		display: grid;
		align-content: start;
		justify-items: end;
		gap: 2px;
	}
	.size {
		font-family: var(--mono);
		font-size: 0.82rem;
		line-height: 22px;
		color: var(--text);
	}
	.here {
		display: flex;
		align-items: center;
		gap: 4px;
		min-height: 24px;
	}
	.what :global(a),
	.here :global(button) {
		position: relative;
		z-index: 1;
	}
	@container settings (max-width: 620px) {
		.choice {
			grid-template-columns: auto 1fr;
		}
		.files {
			grid-column: 2;
			grid-auto-flow: column;
			justify-content: start;
			align-items: center;
			gap: 14px;
		}
	}
</style>
