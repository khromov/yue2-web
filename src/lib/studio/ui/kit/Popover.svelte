<!--
	Something that opens beside a key and closes when it is no longer wanted: a press elsewhere, Escape,
	the key again. In the browser's top layer, so nothing covers or cuts it. Without `trigger` it opens
	where `at` says (a menu under the pointer). It takes the focus when it opens and gives it back.
-->
<script lang="ts">
	import { tick, untrack, type Snippet } from 'svelte';
	import { placeBeside, type Align, type Side } from './place';
	import type { TriggerProps } from './popover';

	let {
		label,
		open = $bindable(false),
		role = 'dialog',
		side = 'bottom',
		align = 'start',
		at,
		anchor,
		padded = true,
		trigger,
		children,
		onopen,
		onclose,
		onkeydown
	}: {
		/** What it is, for screen readers. */
		label: string;
		open?: boolean;
		role?: 'dialog' | 'menu';
		side?: Side;
		align?: Align;
		/** A point in the window instead of a trigger. */
		at?: { x: number; y: number } | null;
		/** What it lines up with instead of its trigger, which is a small part of it. */
		anchor?: HTMLElement;
		padded?: boolean;
		/** `{#snippet trigger(props)}<IconButton {...props} … />{/snippet}` */
		trigger?: Snippet<[TriggerProps]>;
		children: Snippet;
		/** It is there: put the focus where it belongs (otherwise on the first control inside). */
		onopen?: (panel: HTMLElement) => void;
		onclose?: () => void;
		onkeydown?: (e: KeyboardEvent) => void;
	} = $props();

	const id = $props.id();
	let holder: HTMLElement | undefined = $state();
	/** Its content stays until it has closed: the browser gives the focus back from inside it. */
	let there = $state(false);
	/** A press on the trigger closes it (light dismiss) before the click arrives. */
	let openAtPress = false;

	function place(panel: HTMLElement) {
		const beside = at
			? { left: at.x, top: at.y, width: 0, height: 0 }
			: (anchor ?? holder?.firstElementChild)?.getBoundingClientRect();
		if (!beside) return;
		// as large as it wants to be, then what there is room for: measured in the corner, as the room
		// to the right of where it stands would limit its width
		panel.style.cssText = 'left:0;top:0;';
		const box = panel.getBoundingClientRect();
		const view = { width: innerWidth, height: innerHeight };
		const p = placeBeside(beside, box, view, { side, align, gap: at ? 2 : 6 });
		const upright = p.side === 'top' || p.side === 'bottom';
		const limit = upright && box.height > p.room ? `max-height:${p.room}px;` : '';
		panel.style.cssText = `left:${p.left}px;top:${p.top}px;${limit}`;
	}

	/** In its place, with the focus inside. */
	function arrive(panel: HTMLElement) {
		if (!panel.matches(':popover-open')) return;
		place(panel);
		if (onopen) onopen(panel);
		else
			(
				panel.querySelector<HTMLElement>(
					'[autofocus], button:not(:disabled), input:not(:disabled), select, textarea, a[href], [tabindex="0"]'
				) ?? panel
			).focus();
	}

	/** Shown while `open`, and kept beside its trigger. */
	function shown(panel: HTMLElement) {
		if (!open) return;
		const again = (e: Event) => {
			// scrolled inside: it stays where it is
			if (!(e.target instanceof Node && panel.contains(e.target))) place(panel);
		};
		panel.showPopover();
		void tick().then(() => arrive(panel));
		addEventListener('resize', again);
		addEventListener('scroll', again, true);
		return () => {
			removeEventListener('resize', again);
			removeEventListener('scroll', again, true);
			if (panel.matches(':popover-open')) panel.hidePopover();
		};
	}

	/** Asked for at another place while it is open: the press there took the focus away. */
	function moved(panel: HTMLElement) {
		void [at?.x, at?.y, side, align];
		untrack(() => arrive(panel));
	}

	const triggerProps: TriggerProps = $derived({
		onpointerdown: () => (openAtPress = open),
		onclick: (e: MouseEvent) => {
			// detail 0: the keyboard, which presses nothing before
			open = e.detail === 0 ? !open : !openAtPress;
			openAtPress = false;
		},
		'aria-expanded': open,
		'aria-haspopup': role,
		'aria-controls': id
	});
</script>

{#if trigger}<span class="holder" bind:this={holder}>{@render trigger(triggerProps)}</span>{/if}

<div
	{id}
	popover="auto"
	class={['panel-float', { padded }]}
	{role}
	aria-label={label}
	tabindex="-1"
	{onkeydown}
	onbeforetoggle={(e) => {
		if (e.newState === 'open') there = true;
	}}
	ontoggle={(e) => {
		if (e.newState !== 'closed') return;
		there = false;
		open = false;
		onclose?.();
	}}
	{@attach shown}
	{@attach moved}
>
	{#if there}{@render children()}{/if}
</div>

<style>
	.holder {
		display: contents;
	}
	.panel-float {
		position: fixed;
		inset: auto;
		margin: 0;
		padding: 5px;
		min-width: 160px;
		max-width: min(420px, calc(100vw - 16px));
		max-height: calc(100vh - 16px);
		overflow: auto;
		border: 1px solid var(--line-2);
		border-radius: var(--desk-radius);
		background: var(--panel-2);
		color: var(--text);
		box-shadow:
			inset 0 1px 0 rgba(255, 255, 255, 0.05),
			var(--shadow-float);
	}
	.padded {
		padding: 16px;
	}
	.panel-float:focus-visible {
		outline: none;
	}
	.panel-float:popover-open {
		animation: float-in 0.14s var(--ease-out);
	}
	@keyframes float-in {
		from {
			opacity: 0;
			transform: translateY(-3px);
		}
	}
</style>
