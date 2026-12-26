<!--
	How far a job has come, 0..1; null while nobody knows. The words beside it (what is being done, how
	long it takes) belong to whoever shows it, or go in as `text`.
-->
<script lang="ts">
	let {
		label,
		value,
		text,
		thin = false,
		stopped = false
	}: {
		/** What is under way; for screen readers, and shown when there is a `text`. */
		label: string;
		value: number | null;
		/** At the right: "42 %", "about 2 min left". */
		text?: string;
		/** 3 px, for the edge of a clip or a bar. */
		thin?: boolean;
		/** Stopped or failed where it stands: no longer lit. */
		stopped?: boolean;
	} = $props();

	const share = $derived(value === null ? null : Math.max(0, Math.min(1, value)));
</script>

<div class={['progress', { thin, stopped }]}>
	{#if text !== undefined}
		<div class="words"><span>{label}</span><span class="text">{text}</span></div>
	{/if}
	<div
		class="track"
		role="progressbar"
		aria-label={label}
		aria-valuemin={0}
		aria-valuemax={100}
		aria-valuenow={share === null ? undefined : Math.round(share * 100)}
		aria-valuetext={text}
	>
		<span
			class={{ unknown: share === null }}
			style:width={share === null ? undefined : `${share * 100}%`}
		></span>
	</div>
</div>

<style>
	.words {
		display: flex;
		justify-content: space-between;
		gap: 12px;
		margin-bottom: 6px;
		font-size: 0.8rem;
	}
	.words > :first-child {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.text {
		flex: none;
		font-variant-numeric: tabular-nums;
		color: var(--muted);
	}
	.track {
		height: 5px;
		border-radius: 999px;
		background: var(--line-2);
		overflow: hidden;
	}
	.thin .track {
		height: 3px;
	}
	.track span {
		display: block;
		height: 100%;
		border-radius: inherit;
		background: var(--signal);
		transition: width 0.25s linear;
	}
	.stopped .track span {
		background: var(--faint);
	}
	.unknown {
		width: 30%;
		animation: to-and-fro 1.6s ease-in-out infinite alternate;
	}
	.stopped .unknown {
		animation: none;
	}
	@keyframes to-and-fro {
		to {
			transform: translateX(233%);
		}
	}
	/* standing still it would read as 30 % */
	@media (prefers-reduced-motion: reduce) {
		.unknown {
			width: 100%;
			opacity: 0.45;
		}
	}
</style>
