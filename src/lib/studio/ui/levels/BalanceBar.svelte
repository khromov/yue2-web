<!--
	How loud a stem is in one section, beside how loud it is in the whole song (the line). Its top is a
	handle: pulled up or down it sets the stem's own level there. Without `onset` it only shows.
-->
<script lang="ts">
	import { fixed } from '../../../i18n/i18n.svelte';
	import { levelsTexts } from '../../i18n/levels';
	import { GAIN_RANGE } from '../../state/edits';
	import { dragged } from '../kit/dragged';
	import { dbSpoken } from '../kit/level-text';
	import { held } from '../kit/taper';
	import type { Loud } from './balance';
	import { barHeight, barLevel, offsetAfterKey } from './db';

	let {
		label,
		here,
		whole,
		value = 0,
		rest = 0,
		dim = false,
		disabled = false,
		onset,
		onend
	}: {
		label: string;
		/** dB in the section and in the whole song; null: silent, or not measured yet. */
		here: Loud;
		whole: Loud;
		/** The section's own level, dB. */
		value?: number;
		/** Where a double click leads. */
		rest?: number;
		/** Not heard now: muted. */
		dim?: boolean;
		disabled?: boolean;
		onset?: (db: number) => void;
		/** Let go: a step to undo. */
		onend?: () => void;
	} = $props();

	const { t } = levelsTexts;
	let holding = $state(false);

	const beside = $derived.by(() => {
		if (here === null || whole === null) return '';
		const by = Math.round((here - whole) * 10) / 10;
		if (Math.abs(by) < 0.5) return t('section.same');
		const db = fixed(Math.abs(by), 1);
		return by > 0 ? t('section.louder', { db }) : t('section.quieter', { db });
	});

	const drag = dragged(() => {
		if (disabled || !onset) return null;
		const [start, level] = [value, here ?? -30];
		/** Where its top would be, not rounded and not held at rest. */
		let at = level;
		return {
			start() {
				holding = true;
			},
			move(_dx, dy, e) {
				// the top goes with the pointer
				const box = e.currentTarget as HTMLElement;
				at = barLevel(barHeight(at) - dy / box.clientHeight);
				at = level - start + Math.max(GAIN_RANGE[0], Math.min(GAIN_RANGE[1], at - level + start));
				const db = Math.round((at - level + start) * 10) / 10 || 0;
				onset(e.shiftKey ? db : held(db, rest));
			},
			end(moved) {
				holding = false;
				if (moved) onend?.();
			}
		};
	});

	function key(e: KeyboardEvent) {
		if (disabled || !onset || e.metaKey || e.ctrlKey || e.altKey) return;
		const db = offsetAfterKey(value, e.key, e.shiftKey, rest);
		if (db === null) return;
		e.preventDefault();
		onset(db);
	}
</script>

{#snippet inside()}
	{#each [-40, -30, -20, -10] as db (db)}
		<i class="line" style:bottom="{barHeight(db) * 100}%"></i>
	{/each}
	{#if here !== null}
		<span class="fill" style:height="{barHeight(here) * 100}%"></span>
	{/if}
	{#if whole !== null}
		<span class="whole" style:bottom="{barHeight(whole) * 100}%"></span>
	{/if}
{/snippet}

{#if onset}
	<div
		class={['box own', { dim, holding }]}
		role="slider"
		tabindex={disabled ? -1 : 0}
		aria-label={label}
		aria-orientation="vertical"
		aria-valuemin={GAIN_RANGE[0]}
		aria-valuemax={GAIN_RANGE[1]}
		aria-valuenow={value}
		aria-valuetext={beside ? `${dbSpoken(value)}, ${beside}` : dbSpoken(value)}
		aria-disabled={disabled || undefined}
		title={beside}
		onkeydown={key}
		ondblclick={() => {
			if (disabled) return;
			onset(rest);
			onend?.();
		}}
		{@attach drag}
	>
		{@render inside()}
	</div>
{:else}
	<div
		class={['box', { dim }]}
		role="img"
		aria-label={beside ? `${label}: ${beside}` : label}
		title={beside}
	>
		{@render inside()}
	</div>
{/if}

<style>
	.box {
		position: relative;
		width: 100%;
		/* as high as its place: a row of the desk */
		align-self: stretch;
		border-radius: 6px;
		background: var(--well);
		box-shadow: inset 0 0 0 1px var(--line);
		overflow: hidden;
	}
	.own {
		cursor: grab;
		touch-action: pan-x;
		user-select: none;
		-webkit-user-select: none;
	}
	.own.holding {
		cursor: grabbing;
	}
	.own[aria-disabled] {
		cursor: default;
	}
	.line {
		position: absolute;
		left: 1px;
		right: 1px;
		height: 1px;
		background: var(--line);
		opacity: 0.6;
	}
	.fill {
		position: absolute;
		left: 0;
		right: 0;
		bottom: 0;
		border-top: 3px solid var(--stem, var(--muted));
		background: var(--stem-fill-2, var(--panel-3));
	}
	.own:not([aria-disabled]):hover .fill,
	.holding .fill {
		border-top-width: 5px;
	}
	.box:not(.holding) .fill,
	.whole {
		transition:
			height 0.18s var(--ease-out),
			bottom 0.18s var(--ease-out);
	}
	/* dashes, dark at their edge: seen on the bar and above it */
	.whole {
		position: absolute;
		left: 0;
		right: 0;
		height: 2px;
		margin-bottom: -1px;
		background: repeating-linear-gradient(90deg, var(--text) 0 4px, transparent 4px 8px);
	}
	.dim .fill {
		border-top-color: var(--line-2);
		background: var(--panel-2);
	}
	.dim .whole {
		opacity: 0.45;
	}
	@media (prefers-reduced-motion: reduce) {
		.box .fill,
		.whole {
			transition: none;
		}
	}
</style>
