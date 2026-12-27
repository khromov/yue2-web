<!--
	A finished file as its waveform, to listen to and to find a place in: what has played is lit. The
	key that starts it stands beside it (SongMap.svelte).
-->
<script lang="ts">
	import { exportTexts } from '../../i18n/export';
	import { timeText } from '../kit/clock';
	import { dragged } from '../kit/dragged';
	import Waveform from '../kit/Waveform.svelte';
	import { player } from './desk.svelte';
	import type { MadeSound } from './exporter.svelte';
	import type { SoundFacts } from './measure';

	let {
		sound,
		facts,
		name,
		gain = 1
	}: {
		sound: MadeSound;
		facts: SoundFacts;
		name: string;
		/** How many times larger than it is the outline is drawn. */
		gain?: number;
	} = $props();

	const { t } = exportTexts;

	const at = $derived(player.current === sound.id ? player.at : 0);
	const share = $derived(facts.seconds ? Math.min(1, at / facts.seconds) : 0);
	/** Where the pointer is, 0..1. */
	let hover = $state<number | null>(null);

	function shareAt(e: PointerEvent): number {
		const box = (e.currentTarget as Element).getBoundingClientRect();
		return Math.max(0, Math.min(1, (e.clientX - box.left) / box.width));
	}
	// not quite to the end: there it would be over
	const seek = (seconds: number) =>
		player.seek(sound.id, sound.blob, Math.max(0, Math.min(facts.seconds - 0.05, seconds)));

	const pointer = dragged(() => {
		const to = (e: PointerEvent) => seek(shareAt(e) * facts.seconds);
		return { start: to, move: (_x, _y, e) => to(e), end: () => {} };
	});

	const STEPS: Partial<Record<string, number>> = {
		ArrowLeft: -5,
		ArrowDown: -5,
		ArrowRight: 5,
		ArrowUp: 5,
		PageDown: -30,
		PageUp: 30,
		Home: -Infinity,
		End: Infinity
	};
	function key(e: KeyboardEvent) {
		if (e.metaKey || e.ctrlKey || e.altKey) return;
		if (e.key === ' ') void player.toggle(sound.id, sound.blob);
		else if (STEPS[e.key] !== undefined) seek(at + STEPS[e.key]!);
		else return;
		e.preventDefault();
		e.stopPropagation();
	}
</script>

<div
	class="wave"
	role="slider"
	tabindex="0"
	aria-label={t('place', { name })}
	aria-valuemin={0}
	aria-valuemax={Math.round(facts.seconds)}
	aria-valuenow={Math.round(at)}
	aria-valuetext={t('placeOf', { at: timeText(at, false), all: timeText(facts.seconds, false) })}
	onkeydown={key}
	onpointermove={(e) => (hover = shareAt(e))}
	onpointerleave={() => (hover = null)}
	{@attach pointer}
>
	<Waveform peaks={facts.peaks} {gain} />
	<!-- lies over the other, cut off where it plays: neither is drawn again for every frame -->
	<div class="played" style:clip-path="inset(0 {(1 - share) * 100}% 0 0)">
		<Waveform peaks={facts.peaks} {gain} />
	</div>
	{#if share > 0}<i class="head" style:left="{share * 100}%"></i>{/if}
	{#if hover !== null}
		<span class={['tip', { late: hover > 0.9 }]} style:left="{hover * 100}%" aria-hidden="true">
			{timeText(hover * facts.seconds, false)}
		</span>
	{/if}
</div>

<style>
	.wave {
		position: relative;
		height: 100%;
		border-radius: 4px;
		color: var(--wave, var(--muted));
		cursor: pointer;
		touch-action: none;
	}
	.played {
		position: absolute;
		inset: 0;
		color: var(--signal);
	}
	.head {
		position: absolute;
		top: 0;
		bottom: 0;
		width: 1px;
		background: var(--signal);
	}
	.tip {
		position: absolute;
		top: 2px;
		margin-left: 5px;
		padding: 1px 5px;
		border-left: 1px solid var(--muted);
		border-radius: 0 4px 4px 0;
		background: rgba(9, 9, 11, 0.88);
		font-family: var(--mono);
		font-size: 0.7rem;
		pointer-events: none;
	}
	.tip.late {
		margin-left: 0;
		transform: translateX(-100%);
		border-left: 0;
		border-right: 1px solid var(--muted);
		border-radius: 4px 0 0 4px;
	}
</style>
