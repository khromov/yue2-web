<script lang="ts">
	// Every part of the studio's kit in its states, to look at and to try (src/lib/studio/ui/kit).
	// Not linked from the app. Its own headings stay in English; the parts follow the switch.
	import '../../../lib/studio/ui/kit/studio.css';
	import LanguageSwitch from '../../../lib/ui/LanguageSwitch.svelte';
	import { PeakBuilder, type Peaks } from '../../../lib/studio/audio/peaks';
	import type { Level } from '../../../lib/studio/audio/meters';
	import { commonTexts } from '../../../lib/studio/i18n/common';
	import { kitTexts } from '../../../lib/studio/i18n/kit';
	import { secondsPerBeat, STEM_KINDS, type StemKind } from '../../../lib/studio/model';
	import Clock from '../../../lib/studio/ui/kit/Clock.svelte';
	import { barText, timeText } from '../../../lib/studio/ui/kit/clock';
	import Dialog from '../../../lib/studio/ui/kit/Dialog.svelte';
	import Empty from '../../../lib/studio/ui/kit/Empty.svelte';
	import Fader from '../../../lib/studio/ui/kit/Fader.svelte';
	import Hatch from '../../../lib/studio/ui/kit/Hatch.svelte';
	import Icon from '../../../lib/studio/ui/kit/Icon.svelte';
	import IconButton from '../../../lib/studio/ui/kit/IconButton.svelte';
	import { ICON_NAMES } from '../../../lib/studio/ui/kit/icons';
	import Knob from '../../../lib/studio/ui/kit/Knob.svelte';
	import { panShort, panSpoken } from '../../../lib/studio/ui/kit/level-text';
	import LevelMeter from '../../../lib/studio/ui/kit/LevelMeter.svelte';
	import Menu from '../../../lib/studio/ui/kit/Menu.svelte';
	import { underPointer } from '../../../lib/studio/ui/kit/popover';
	import type { MenuEntry } from '../../../lib/studio/ui/kit/menu';
	import Popover from '../../../lib/studio/ui/kit/Popover.svelte';
	import ProgressBar from '../../../lib/studio/ui/kit/ProgressBar.svelte';
	import Segmented from '../../../lib/studio/ui/kit/Segmented.svelte';
	import Shortcut from '../../../lib/studio/ui/kit/Shortcut.svelte';
	import Slider from '../../../lib/studio/ui/kit/Slider.svelte';
	import StemName from '../../../lib/studio/ui/kit/StemName.svelte';
	import Stepper from '../../../lib/studio/ui/kit/Stepper.svelte';
	import { toasts } from '../../../lib/studio/ui/kit/toast-list.svelte';
	import Toasts from '../../../lib/studio/ui/kit/Toasts.svelte';
	import Waveform from '../../../lib/studio/ui/kit/Waveform.svelte';

	const { t } = commonTexts;
	const { t: k } = kitTexts;
	const RATE = 48000;
	const TEMPO = 104;
	const METER = { beats: 4, unit: 4 } as const;

	/** Something to look at for each kind: eight seconds of made-up playing. */
	function sound(kind: StemKind): Float32Array {
		const out = new Float32Array(8 * RATE);
		const beat = secondsPerBeat(TEMPO) * RATE;
		const seed = STEM_KINDS.indexOf(kind) + 1;
		const struck = ['drums', 'guitar', 'piano', 'keys', 'bass'].includes(kind);
		const every = beat / (kind === 'drums' ? 2 : 1);
		for (let i = 0; i < out.length; i++) {
			const inside = (i % every) / every;
			const shape = struck
				? Math.exp(-inside * (kind === 'drums' ? 9 : 3))
				: 0.55 + 0.45 * Math.sin((i / beat) * 0.9 * Math.PI + seed);
			const rests = Math.sin((i / beat / 4) * Math.PI + seed) > -0.72 ? 1 : 0.03;
			out[i] =
				Math.sin(i * 0.031 * seed) * Math.sin(i * 0.0007 * seed + seed) * shape * rests * 0.85;
		}
		return out;
	}
	const sounds = Object.fromEntries(STEM_KINDS.map((s) => [s, sound(s)])) as Record<
		StemKind,
		Float32Array
	>;
	const peaks = Object.fromEntries(
		STEM_KINDS.map((s) => {
			const b = new PeakBuilder();
			b.add([sounds[s]]);
			return [s, b.peaks()];
		})
	) as Record<StemKind, Peaks>;

	// the desk
	let playing = $state(false);
	let startedAt = 0;
	const seconds = () => (playing ? (performance.now() - startedAt) / 1000 : 0);
	let loop = $state(true);
	let click = $state(false);
	let armed = $state(false);
	const strips = $state(
		STEM_KINDS.map((kind, i) => ({
			kind,
			level: [0, -3.5, -6, -9, -12, -18, -60, 2, -4, 0][i],
			pan: [0, 0, 0, -0.45, 0.3, 0.6, 0, -0.1, 0, 0][i],
			mute: i === 5,
			solo: i === 0
		}))
	);
	let master = $state(0);
	let over = $state(false);
	const levelOf = (kind: StemKind, db: number, mute: boolean) => (): Level => {
		if (mute || db <= -60) return { peak: 0, rms: 0 };
		const at = Math.floor((seconds() % 8) * RATE);
		let peak = 0;
		let sum = 0;
		for (let i = at; i < at + 800; i++) {
			const x = Math.abs(sounds[kind][i % sounds[kind].length]);
			peak = Math.max(peak, x);
			sum += x * x;
		}
		const gain = 10 ** (db / 20);
		return { peak: peak * gain, rms: Math.sqrt(sum / 800) * gain };
	};

	let takes = $state<1 | 2 | 4>(2);
	let view = $state<'chords' | 'words' | 'both'>('both');
	let style = $state(1.2);
	let words = $state(1.6);
	let tempo = $state(104);
	let bars = $state(8);
	let zoom = $state(1);
	let dialog = $state(false);
	let small = $state(false);
	let pointer = $state<{ x: number; y: number } | null>(null);
	let pointerOpen = $state(false);
	let picked = $state('A');

	const clipMenu: MenuEntry[] = $derived([
		{ heading: 'Drums, Chorus 2' },
		{ label: t('play'), icon: 'play', shortcut: 'space', onselect: () => {} },
		{ label: t('duplicate'), icon: 'copy', shortcut: 'mod+d', onselect: () => {} },
		{
			label: 'Cut at the playhead',
			icon: 'scissors',
			note: 'Move the playhead into the clip first',
			disabled: true,
			onselect: () => {}
		},
		null,
		{ label: t('delete'), icon: 'trash', shortcut: 'backspace', danger: true, onselect: () => {} }
	]);
	const takeMenu: MenuEntry[] = $derived(
		['A', 'B', 'C'].map((x) => ({
			label: `Take ${x}`,
			checked: picked === x,
			onselect: () => (picked = x)
		}))
	);
	const stemMenu: MenuEntry[] = $derived(
		STEM_KINDS.map((s) => ({
			label: t(`stem.${s}`),
			icon: `stem-${s}` as const,
			stem: s,
			onselect: () => {}
		}))
	);
</script>

<svelte:head><title>The studio’s kit</title></svelte:head>

<div class="page">
	<header>
		<h1>The kit</h1>
		<LanguageSwitch />
	</header>

	<section class="wide">
		<h2>A desk</h2>
		<div class="desk">
			<div class="transport">
				<IconButton icon="to-start" label="To the start" shortcut="enter" />
				<IconButton
					icon={playing ? 'stop' : 'play'}
					label={playing ? t('stop') : t('play')}
					shortcut="space"
					size="l"
					face
					onclick={() => {
						startedAt = performance.now();
						playing = !playing;
					}}
				/>
				<IconButton
					icon="record"
					label={t('stem.recording')}
					size="l"
					face
					tone="record"
					pressed={armed}
					onclick={() => (armed = !armed)}
				/>
				<IconButton
					icon="loop"
					label="Loop"
					shortcut="l"
					pressed={loop}
					onclick={() => (loop = !loop)}
				/>
				<IconButton
					icon="metronome"
					label="Click"
					pressed={click}
					onclick={() => (click = !click)}
				/>
				<span class="rule"></span>
				<Clock
					label={k('clock.time')}
					running={playing}
					read={() => timeText(seconds())}
					widest="0:00.0"
					size="l"
				/>
				<Clock
					label={k('clock.bar')}
					running={playing}
					read={() => barText(seconds() / secondsPerBeat(TEMPO), METER)}
					widest="00.0"
				/>
				<span class="rule"></span>
				<Stepper label="Tempo" bind:value={tempo} min={40} max={240} unit="BPM" />
				<Stepper label="Bars" bind:value={bars} min={1} max={32} />
				<span class="end"></span>
				<IconButton icon="undo" label={t('undo')} shortcut="mod+z" />
				<IconButton
					icon="redo"
					label={t('redo')}
					shortcut="mod+shift+z"
					why="There is nothing to redo"
				/>
				<IconButton icon="settings" label="Settings" />
			</div>
			<div class="lanes">
				{#each strips as s (s.kind)}
					<div class={['lane', { muted: s.mute }]} data-stem={s.kind}>
						<div class="head">
							<StemName
								kind={s.kind}
								name={s.kind === 'other' ? 'Everything the splitter could not place' : undefined}
							/>
							<span class="end"></span>
							<IconButton
								size="s"
								tone="quiet"
								label="Mute"
								pressed={s.mute}
								onclick={() => (s.mute = !s.mute)}
							>
								M
							</IconButton>
							<IconButton size="s" label="Solo" pressed={s.solo} onclick={() => (s.solo = !s.solo)}>
								S
							</IconButton>
						</div>
						<div class="clip">
							<b>{t('section.verse')} 1</b>
							<div class="sound"><Waveform peaks={peaks[s.kind]} to={(4 * RATE) / zoom} /></div>
						</div>
						<div class="clip chosen">
							<b>{t('section.chorus')} 1</b>
							<div class="sound">
								<Waveform peaks={peaks[s.kind]} from={4 * RATE} to={4 * RATE + (4 * RATE) / zoom} />
							</div>
							{#if s.kind === 'bass' || s.kind === 'piano'}<Hatch label={k('outOfDate')} />{/if}
						</div>
					</div>
				{/each}
			</div>
			<div class="strips">
				{#each strips as s (s.kind)}
					<div class="strip" data-stem={s.kind}>
						<Icon name={`stem-${s.kind}`} />
						<Knob
							label="{t(`stem.${s.kind}`)}, pan"
							bind:value={s.pan}
							spoken={panSpoken}
							short={panShort}
						/>
						<div class="pair">
							<Fader label="{t(`stem.${s.kind}`)}, level" bind:value={s.level} />
							<div class="ladder">
								<LevelMeter read={levelOf(s.kind, s.level, s.mute)} running={playing} />
							</div>
						</div>
						<span class="who">{t(`stem.${s.kind}`)}</span>
					</div>
				{/each}
				<div class="strip main">
					<Icon name="levels" />
					<div class="pair">
						<Fader label="Whole mix, level" bind:value={master} />
						<div class="ladder">
							<LevelMeter
								read={() => {
									const all = strips.map((s) => levelOf(s.kind, s.level + master, s.mute)());
									return {
										peak: all.reduce((a, l) => a + l.peak, 0),
										rms: Math.hypot(...all.map((l) => l.rms))
									};
								}}
								running={playing}
								overs
								bind:over
								name="Whole mix"
							/>
						</div>
					</div>
					<span class="who">Whole mix</span>
				</div>
			</div>
		</div>
	</section>

	<section>
		<h2>Colours</h2>
		<div class="swatches">
			{#each STEM_KINDS as s (s)}
				<div data-stem={s}>
					<i class="wave"></i><i class="fill"></i><i class="fill2"></i>
					<span class="text">{t(`stem.${s}`)}</span>
				</div>
			{/each}
		</div>
	</section>

	<section>
		<h2>Choices</h2>
		<div class="row">
			<Segmented
				label="Takes"
				bind:value={takes}
				options={[
					{ value: 1, label: '1' },
					{ value: 2, label: '2' },
					{ value: 4, label: '4' }
				]}
			/>
			<Segmented
				label="Show"
				bind:value={view}
				options={[
					{ value: 'chords', label: 'Chords', icon: 'note' },
					{ value: 'words', label: 'Lyrics' },
					{ value: 'both', label: 'Both' }
				]}
			/>
			<Segmented
				label="Zoom"
				size="s"
				bind:value={zoom}
				options={[
					{ value: 1, label: 'Whole', icon: 'zoom-out', iconOnly: true },
					{ value: 40, label: 'Close', icon: 'zoom-in', iconOnly: true },
					{ value: 100, label: 'Closest', disabled: true }
				]}
			/>
		</div>
		<div class="sliders">
			<Slider
				label="Style"
				bind:value={style}
				min={0}
				max={3}
				step={0.1}
				rest={1.2}
				text={(v: number) => v.toFixed(1)}
				note="How closely it keeps to the style line."
			/>
			<Slider
				label="Lyrics"
				bind:value={words}
				min={0}
				max={3}
				step={0.1}
				rest={1.6}
				text={(v: number) => v.toFixed(1)}
			/>
		</div>
	</section>

	<section>
		<h2>Things that open</h2>
		<div class="row">
			<Menu label="Clip" entries={clipMenu}>
				{#snippet trigger(props)}<IconButton {...props} icon="more" label="Clip" face />{/snippet}
			</Menu>
			<Menu label="Take" entries={takeMenu}>
				{#snippet trigger(props)}<button type="button" class="small" {...props}>
						Take {picked}
					</button>{/snippet}
			</Menu>
			<Menu label="Add a stem" entries={stemMenu}>
				{#snippet trigger(props)}<button type="button" class="small" {...props}>
						Add a stem
					</button>{/snippet}
			</Menu>
			<Popover label="Strength" side="top">
				{#snippet trigger(props)}<button type="button" class="small" {...props}>
						Strength
					</button>{/snippet}
				<div style:width="240px">
					<Slider label="Style" bind:value={style} min={0} max={3} step={0.1} rest={1.2} />
				</div>
			</Popover>
			<button type="button" class="small" onclick={() => (dialog = true)}>A form</button>
			<button type="button" class="small" onclick={() => (small = true)}>A question</button>
		</div>
		<!-- svelte-ignore a11y_no_static_element_interactions -->
		<div
			class="spot"
			oncontextmenu={underPointer((at) => {
				pointer = at;
				pointerOpen = true;
			})}
		>
			Right-click here
		</div>
		<Menu label="Here" entries={clipMenu} at={pointer} bind:open={pointerOpen} />
		<div class="row">
			<button
				type="button"
				class="small"
				onclick={() =>
					toasts.show({
						text: 'Chorus 2 deleted',
						action: { label: () => t('undo'), run: () => {} }
					})}
			>
				News
			</button>
			<button
				type="button"
				class="small"
				onclick={() =>
					toasts.show({
						tone: 'warning',
						text: 'The voice alone came with a guitar in it. Listen before you keep it.'
					})}
			>
				Warning
			</button>
			<button
				type="button"
				class="small"
				onclick={() =>
					toasts.show({
						tone: 'error',
						text: 'There is no room left to store the takes. Delete some, or free space on this computer.',
						action: { label: () => t('tryAgain'), run: () => {} }
					})}
			>
				Error
			</button>
		</div>
	</section>

	<section>
		<h2>Under way</h2>
		<div class="stack">
			<ProgressBar label="Making the drums, take 2 of 4" value={0.42} text="42 %" />
			<ProgressBar label="Loading the music model" value={null} text="…" />
			<ProgressBar label="Making the bass" value={0.7} text={t('stop')} stopped />
			<ProgressBar label="Thin" value={0.55} thin />
			<div class="lying">
				<LevelMeter
					read={levelOf('vocals', 0, false)}
					running={playing}
					lying
					overs
					name="Microphone"
				/>
			</div>
		</div>
	</section>

	<section>
		<h2>Waveforms</h2>
		<div class="stack">
			<div class="wave-row" data-stem="vocals"><Waveform peaks={peaks.vocals} /></div>
			<div class="wave-row" data-stem="vocals">
				<Waveform peaks={peaks.vocals} played={0.37} />
			</div>
			<div class="wave-row" data-stem="vocals">
				<Waveform
					peaks={peaks.vocals}
					from={RATE}
					to={RATE + 2000}
					samples={{ from: 0, channels: [sounds.vocals] }}
				/>
			</div>
			<div class="wave-row" data-stem="vocals"><Waveform peaks={null} /></div>
		</div>
	</section>

	<section>
		<h2>Nothing here yet</h2>
		<Empty title="No stems yet" icon="split">
			Make the whole band first. It comes back as separate stems, and any of them can be replaced.
			{#snippet actions()}
				<button type="button" class="primary">Make the band</button>
				<button type="button">Bring a song file</button>
			{/snippet}
		</Empty>
		<Empty title="No takes of the bass here" icon="stem-bass" small level={3}>
			Make some, or record your own.
		</Empty>
	</section>

	<section>
		<h2>Shortcuts</h2>
		<p class="row">
			<Shortcut keys="space" /><Shortcut keys="mod+shift+z" /><Shortcut keys="alt+arrowleft" />
			<Shortcut keys="mod+plus" /><Shortcut keys="delete" />
		</p>
	</section>

	<section class="wide">
		<h2>Icons</h2>
		<div class="icons">
			{#each ICON_NAMES as name (name)}
				<span><Icon {name} size={20} /><small>{name}</small></span>
			{/each}
		</div>
	</section>
</div>

<Dialog title="A take of your own" bind:open={dialog}>
	<p>Sing or play along with the song. Headphones keep the song out of the recording.</p>
	<br />
	<label for="name">Name</label>
	<input id="name" type="text" value="My voice" />
	{#snippet actions()}
		<button type="button" onclick={() => (dialog = false)}>{t('cancel')}</button>
		<button type="button" class="primary" onclick={() => (dialog = false)}>{t('done')}</button>
	{/snippet}
</Dialog>
<Dialog title="Delete this song?" bind:open={small} size="s">
	Its stems and recordings go with it. This can’t be undone.
	{#snippet actions()}
		<button type="button" onclick={() => (small = false)}>{t('cancel')}</button>
		<button type="button" class="danger" onclick={() => (small = false)}>{t('delete')}</button>
	{/snippet}
</Dialog>
<Toasts />

<style>
	.page {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		gap: 20px;
		max-width: 1500px;
		margin: 0 auto;
		padding: 20px;
	}
	header,
	.wide {
		grid-column: 1 / -1;
	}
	header {
		display: flex;
		justify-content: space-between;
		align-items: center;
	}
	h1 {
		font-family: var(--display);
		font-size: 1.6rem;
	}
	section {
		display: grid;
		gap: 14px;
		align-content: start;
	}
	h2 {
		font-size: 0.95rem;
	}
	.row {
		display: flex;
		flex-wrap: wrap;
		gap: 10px;
		align-items: center;
	}
	.stack {
		display: grid;
		gap: 14px;
	}
	.desk {
		border: 1px solid var(--line);
		border-radius: var(--desk-radius);
		background: var(--panel);
		overflow: hidden;
	}
	.transport {
		display: flex;
		align-items: center;
		gap: 6px;
		padding: 10px 14px;
		border-bottom: 1px solid var(--line);
	}
	.rule {
		width: 1px;
		height: 28px;
		margin: 0 10px;
		background: var(--line-2);
	}
	.end {
		flex: 1;
	}
	.lane {
		display: grid;
		grid-template-columns: 210px 1fr 1fr;
		height: 60px;
		border-bottom: 1px solid var(--line);
		background: var(--bg-2);
	}
	.lane .head {
		display: flex;
		align-items: center;
		gap: 4px;
		padding: 0 10px 0 12px;
		border-left: 3px solid var(--stem);
		background: var(--panel);
		font-size: 0.84rem;
		font-weight: 600;
		min-width: 0;
	}
	.lane.muted .clip {
		opacity: 0.4;
	}
	.clip {
		position: relative;
		margin: 3px 1px;
		border-radius: 6px;
		background: var(--stem-fill);
		color: var(--stem);
		overflow: hidden;
	}
	.clip.chosen {
		background: var(--stem-fill-2);
	}
	/* over everything on the clip, the hatching too */
	.clip.chosen::after {
		content: '';
		position: absolute;
		inset: 0;
		border: 1.5px solid var(--signal);
		border-radius: inherit;
	}
	.sound {
		position: absolute;
		inset: 17px 0 3px;
	}
	/* above the hatching */
	.clip b {
		position: absolute;
		z-index: 1;
		left: 7px;
		top: 4px;
		font-size: 0.7rem;
		font-weight: 600;
		line-height: 1.2;
		color: var(--stem-text);
	}
	.strips {
		display: flex;
		gap: 1px;
		background: var(--line);
	}
	.strip {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 10px;
		height: 370px;
		padding: 14px 4px 12px;
		background: var(--panel);
		border-top: 3px solid var(--stem);
	}
	.strip > :global(svg) {
		color: var(--stem);
	}
	.strip.main {
		border-top-color: var(--line-2);
		background: var(--panel-2);
	}
	.pair {
		flex: 1;
		min-height: 0;
		display: flex;
		gap: 4px;
	}
	.ladder {
		padding: 14px 0 34px;
	}
	.who {
		max-width: 100%;
		font-size: 0.78rem;
		font-weight: 600;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.swatches {
		display: grid;
		gap: 6px;
	}
	.swatches div {
		display: grid;
		grid-template-columns: 60px 60px 60px 1fr;
		gap: 4px;
		align-items: center;
	}
	.swatches i {
		height: 24px;
		border-radius: 5px;
	}
	.wave {
		background: var(--stem);
	}
	.fill {
		background: var(--stem-fill);
	}
	.fill2 {
		background: var(--stem-fill-2);
	}
	.swatches .text {
		padding-left: 8px;
		font-size: 0.84rem;
		color: var(--stem-text);
	}
	.sliders {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 24px;
	}
	.spot {
		padding: 18px;
		border: 1px dashed var(--line-2);
		border-radius: var(--desk-radius);
		color: var(--muted);
		font-size: 0.84rem;
		text-align: center;
	}
	.wave-row {
		height: 48px;
		padding: 3px 6px;
		border-radius: 6px;
		background: var(--stem-fill);
		color: var(--stem);
	}
	.icons {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(96px, 1fr));
		gap: 14px 6px;
	}
	.icons span {
		display: grid;
		justify-items: center;
		gap: 6px;
	}
	small {
		font-family: var(--mono);
		font-size: 0.68rem;
		color: var(--faint);
	}
</style>
