<script lang="ts">
	// A row of level bars: the signature of the interface. Decorative (aria-hidden): the run panel
	// lights them up to the run's progress, the hero lets them breathe while a run is live.
	import { silhouette } from './peaks';

	let {
		count = 64,
		progress = 1,
		live = false,
		seed = 7,
		tone = 'signal'
	}: {
		count?: number;
		/** 0–1: bars left of this are lit. */
		progress?: number;
		/** Animate (only when motion is allowed). */
		live?: boolean;
		seed?: number;
		tone?: 'signal' | 'ghost' | 'error';
	} = $props();

	const heights = $derived(silhouette(count, seed));
	const lit = $derived(Math.round(Math.max(0, Math.min(1, progress)) * count));
</script>

<div class="bars {tone}" class:live aria-hidden="true">
	{#each heights as h, i (i)}
		<span
			class:lit={i < lit}
			class:edge={live && i >= lit - 4 && i <= lit}
			style:--h={h.toFixed(3)}
			style:--d={`-${((i * 0.137) % 1.3).toFixed(2)}s`}
		></span>
	{/each}
</div>

<style>
	.bars {
		display: flex;
		align-items: center;
		gap: clamp(1px, 0.35vw, 3px);
		height: 100%;
		width: 100%;
	}
	span {
		flex: 1;
		min-width: 1px;
		height: calc(var(--h) * 100%);
		border-radius: 999px;
		background: var(--line-2);
		transform-origin: center;
		transition:
			background 0.4s,
			box-shadow 0.4s;
	}
	.signal span.lit {
		background: linear-gradient(180deg, var(--signal), var(--signal-2));
	}
	.signal span.edge {
		box-shadow: 0 0 14px rgba(214, 255, 60, 0.75);
	}
	.error span.lit {
		background: rgba(255, 111, 111, 0.55);
	}
	.ghost span {
		background: linear-gradient(180deg, rgba(214, 255, 60, 0.32), rgba(214, 255, 60, 0.02));
	}
	.live span.lit,
	.live.ghost span {
		animation: breathe 1.3s ease-in-out infinite alternate;
		animation-delay: var(--d);
	}
	.live span.edge {
		animation: jump 0.42s ease-in-out infinite alternate;
		animation-delay: var(--d);
	}
	@keyframes breathe {
		from {
			transform: scaleY(1);
		}
		to {
			transform: scaleY(0.62);
		}
	}
	@keyframes jump {
		from {
			transform: scaleY(1.08);
		}
		to {
			transform: scaleY(0.3);
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.live span {
			animation: none !important;
		}
	}
</style>
