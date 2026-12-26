<!--
	Where the song is: a line down through the ruler and all lanes. It moves by itself once a frame, so
	that nothing else has to.
-->
<script lang="ts">
	import { studio } from '../../state/studio.svelte';
	import { onFrame } from '../kit/frames';
	import { stemsView } from './stems-view.svelte';
	import { xOf } from './time-view';

	function moves(line: HTMLElement) {
		const place = (beat: number) => {
			const x = xOf(stemsView.time, beat);
			line.style.transform = `translate3d(${x}px, 0, 0)`;
			line.style.visibility = x < -1 || x > stemsView.time.width ? 'hidden' : 'visible';
		};
		if (!studio.transport.playing) return place(studio.transport.at);
		stemsView.stay();
		return onFrame(() => {
			const { beat } = studio.transport;
			stemsView.followPlayhead(beat);
			place(beat);
		});
	}
</script>

<div class="line" aria-hidden="true" {@attach moves}></div>

<style>
	.line {
		position: absolute;
		top: 28px;
		bottom: 0;
		left: 0;
		z-index: 3;
		width: 1.5px;
		margin-left: -0.75px;
		background: var(--signal);
		pointer-events: none;
		will-change: transform;
	}
	.line::before {
		content: '';
		position: absolute;
		top: 0;
		left: -4.25px;
		border: 5px solid transparent;
		border-top: 7px solid var(--signal);
	}
</style>
