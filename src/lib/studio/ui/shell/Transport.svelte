<!-- Play, loop, click and voice: the keys in the middle of the bar, around the display. -->
<script lang="ts">
	import { commonTexts } from '../../i18n/common';
	import { shellTexts } from '../../i18n/shell';
	import { studio } from '../../state/studio.svelte';
	import IconButton from '../kit/IconButton.svelte';
	import { isRecording, nextLoop, playOrStop, toStart } from './frame.svelte';
	import ReadAloud from './ReadAloud.svelte';
	import Readout from './Readout.svelte';

	const { t } = shellTexts;
	const { transport } = studio;
	const recording = $derived(isRecording());
	/** Moving about would pull the song away from under the voice. */
	const why = $derived(recording && t('play.notNow'));
	const playLabel = $derived(
		recording ? t('play.recording') : commonTexts.t(transport.playing ? 'stop' : 'play')
	);
</script>

<div class="transport" role="group" aria-label={t('play.controls')}>
	<IconButton icon="to-start" label={t('play.start')} shortcut="home" {why} onclick={toStart} />
	<span class={['play', { recording }]}>
		<IconButton
			icon={transport.playing ? 'stop' : 'play'}
			label={playLabel}
			shortcut="space"
			size="l"
			face
			onclick={playOrStop}
			class={transport.playing ? 'live' : undefined}
		/>
	</span>
	<Readout />
	<IconButton
		icon="loop"
		label={t(`loop.${transport.loop}`)}
		shortcut="l"
		class={transport.loop === 'off' ? undefined : 'lit'}
		{why}
		onclick={nextLoop}
	/>
	<IconButton
		icon="metronome"
		label={t('metronome')}
		shortcut="k"
		pressed={transport.metronome.on}
		onclick={() => transport.setMetronome(!transport.metronome.on)}
	/>
	<ReadAloud />
</div>

<style>
	.transport {
		display: flex;
		align-items: center;
		gap: 6px;
	}
	.play {
		margin: 0 4px;
	}
	.play :global(.key.live),
	.play :global(.key.live:hover:not(:disabled)) {
		border-color: transparent;
		background: var(--signal);
		color: var(--signal-ink);
	}
	.play.recording :global(.key.live),
	.play.recording :global(.key.live:hover:not(:disabled)) {
		background: var(--record);
		color: #1f0503;
	}
	/* one of three: on for the section and the song, and the strip shows which; read, or sung */
	.transport :global(.key.lit),
	.transport :global(.key.lit:hover:not(:disabled)) {
		border-color: var(--signal-line);
		background: var(--signal-soft);
		color: var(--signal);
	}
</style>
