<!--
	Slanting lines over what no longer fits what it was made for: a clip whose section has changed since.
	Lay it into something positioned, before the waveform: that is drawn over the lines, and the words of
	`label`, at the lower right, over both.
-->
<script lang="ts">
	let { label }: { /** "Out of date"; or say it elsewhere on the clip. */ label?: string } =
		$props();
</script>

<div class="hatch">
	{#if label}<span>{label}</span>{/if}
</div>

<style>
	.hatch {
		position: absolute;
		inset: 0;
		border-radius: inherit;
		overflow: hidden;
		pointer-events: none;
		background: repeating-linear-gradient(
			-45deg,
			rgba(255, 255, 255, 0.13) 0 1px,
			transparent 1px 7px
		);
	}
	span {
		position: absolute;
		z-index: 1;
		right: 5px;
		bottom: 5px;
		max-width: calc(100% - 10px);
		padding: 1px 6px;
		border-radius: 5px;
		background: rgba(9, 9, 11, 0.88);
		font-size: 0.7rem;
		font-weight: 550;
		line-height: 1.5;
		color: var(--text);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
</style>
