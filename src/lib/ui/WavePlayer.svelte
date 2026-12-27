<script module lang="ts">
	/** One take plays at a time. */
	let playingNow: HTMLAudioElement | null = null;
</script>

<script lang="ts">
	import { t } from '../i18n/i18n.svelte';
	import { formatDuration } from './format';
	import { barsFrom, loadPeaks } from './peaks';

	let {
		id,
		src,
		blob,
		seconds,
		title
	}: {
		/** Cache key for the decoded peaks. */
		id: string;
		src: string;
		blob: Blob;
		/** Known length, until the audio reports its own. */
		seconds: number;
		title: string;
	} = $props();

	let audio = $state<HTMLAudioElement>();
	let peaks = $state.raw<Float32Array | null>(null);
	/** No Web Audio or the file would not decode: fall back to the browser's own player. */
	let failed = $state(false);
	let playing = $state(false);
	let time = $state(0);
	let duration = $state(0);
	let hover = $state<number | null>(null);
	let width = $state(0);
	let height = $state(0);
	let dragging = false;

	const total = $derived(duration > 0 ? duration : seconds);
	const frac = $derived(total > 0 ? Math.min(1, time / total) : 0);

	/** Decodes the take only when it scrolls near the viewport. */
	function decodeWhenNear(wave: HTMLDivElement) {
		if (typeof OfflineAudioContext === 'undefined') {
			failed = true;
			return;
		}
		const io = new IntersectionObserver(
			(entries) => {
				if (!entries.some((e) => e.isIntersecting)) return;
				io.disconnect();
				loadPeaks(id, blob)
					.then((p) => (peaks = p))
					.catch(() => (failed = true));
			},
			{ rootMargin: '300px' }
		);
		io.observe(wave);
		return () => io.disconnect();
	}

	/** A detached <audio> keeps playing: stop it when the take goes away. */
	function stopWhenGone(el: HTMLAudioElement) {
		return () => {
			el.pause();
			if (playingNow === el) playingNow = null;
		};
	}

	/** Follows the playhead smoothly while playing. */
	function followPlayhead(el: HTMLAudioElement) {
		if (!playing) return;
		let raf = 0;
		const tick = () => {
			time = el.currentTime;
			raf = requestAnimationFrame(tick);
		};
		raf = requestAnimationFrame(tick);
		return () => cancelAnimationFrame(raf);
	}

	let colors: { played: string; dim: string; ahead: string; rest: string } | null = null;

	function draw(c: HTMLCanvasElement) {
		const w = width;
		const h = height;
		const p = peaks;
		const f = frac;
		const hv = hover;
		if (!w || !h) return;
		const dpr = window.devicePixelRatio || 1;
		if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) {
			c.width = Math.round(w * dpr);
			c.height = Math.round(h * dpr);
		}
		const ctx = c.getContext('2d');
		if (!ctx) return;
		if (!colors) {
			const css = getComputedStyle(c);
			const v = (name: string, fallback: string) => css.getPropertyValue(name).trim() || fallback;
			colors = {
				played: v('--wave-played', '#d6ff3c'),
				dim: v('--wave-dim', 'rgba(214, 255, 60, 0.55)'),
				ahead: v('--wave-ahead', 'rgba(214, 255, 60, 0.35)'),
				rest: v('--wave-rest', '#3b3b45')
			};
		}
		ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
		ctx.clearRect(0, 0, w, h);
		const step = 4;
		const bw = 2.5;
		const n = Math.max(1, Math.floor(w / step));
		const bars = p ? barsFrom(p, n) : null;
		const offset = (w - n * step + (step - bw)) / 2;
		const mid = h / 2;
		const playedX = f * w;
		const hoverX = hv === null ? -1 : hv * w;
		for (let i = 0; i < n; i++) {
			const x = offset + i * step;
			const cx = x + bw / 2;
			const v = bars ? Math.max(0.05, bars[i]) : 0.06;
			const bh = Math.max(2, v * (h - 2));
			let fill: string;
			if (hoverX >= 0 && hoverX < playedX) {
				fill = cx <= hoverX ? colors.played : cx <= playedX ? colors.dim : colors.rest;
			} else {
				fill = cx <= playedX ? colors.played : cx <= hoverX ? colors.ahead : colors.rest;
			}
			ctx.fillStyle = fill;
			ctx.beginPath();
			if (ctx.roundRect) ctx.roundRect(x, mid - bh / 2, bw, bh, bw / 2);
			else ctx.rect(x, mid - bh / 2, bw, bh);
			ctx.fill();
		}
	}

	async function toggle() {
		if (!audio) return;
		if (audio.paused) {
			try {
				await audio.play();
			} catch {
				/* blocked or aborted: the button stays on play */
			}
		} else {
			audio.pause();
		}
	}

	function seekTo(seconds: number) {
		if (!audio || !(total > 0)) return;
		const t = Math.min(total, Math.max(0, seconds));
		audio.currentTime = t;
		time = t;
	}

	function fracAt(e: PointerEvent & { currentTarget: HTMLDivElement }): number {
		const r = e.currentTarget.getBoundingClientRect();
		return Math.min(1, Math.max(0, (e.clientX - r.left) / Math.max(1, r.width)));
	}

	function onkeydown(e: KeyboardEvent) {
		let t = time;
		switch (e.key) {
			case 'ArrowRight':
			case 'ArrowUp':
				t += 5;
				break;
			case 'ArrowLeft':
			case 'ArrowDown':
				t -= 5;
				break;
			case 'PageUp':
				t += 30;
				break;
			case 'PageDown':
				t -= 30;
				break;
			case 'Home':
				t = 0;
				break;
			case 'End':
				t = total;
				break;
			case ' ':
				e.preventDefault();
				void toggle();
				return;
			default:
				return;
		}
		e.preventDefault();
		seekTo(t);
	}
</script>

<div class={['player', { playing, failed }]}>
	<audio
		bind:this={audio}
		{@attach followPlayhead}
		{@attach stopWhenGone}
		{src}
		preload="metadata"
		controls={failed}
		onplay={() => {
			playing = true;
			if (playingNow && playingNow !== audio) playingNow.pause();
			playingNow = audio ?? null;
		}}
		onpause={() => (playing = false)}
		onended={() => {
			playing = false;
			time = total;
		}}
		ontimeupdate={() => {
			if (!playing && audio) time = audio.currentTime;
		}}
		onloadedmetadata={() => {
			if (audio && Number.isFinite(audio.duration)) duration = audio.duration;
		}}
	></audio>

	{#if !failed}
		<button
			type="button"
			class="play"
			aria-label={t(playing ? 'player.pause' : 'player.play', { title })}
			onclick={toggle}
		>
			{#if playing}
				<svg viewBox="0 0 24 24" aria-hidden="true">
					<rect x="6" y="5" width="4.2" height="14" rx="1.2" /><rect
						x="13.8"
						y="5"
						width="4.2"
						height="14"
						rx="1.2"
					/>
				</svg>
			{:else}
				<svg viewBox="0 0 24 24" aria-hidden="true">
					<path
						d="M8 5.6v12.8a1 1 0 0 0 1.52.85l10.2-6.4a1 1 0 0 0 0-1.7L9.52 4.75A1 1 0 0 0 8 5.6Z"
					/>
				</svg>
			{/if}
		</button>
		<div class="track">
			<div
				class={['wave', { loading: !peaks }]}
				{@attach decodeWhenNear}
				bind:clientWidth={width}
				bind:clientHeight={height}
				role="slider"
				tabindex="0"
				aria-label={t('player.position', { title })}
				aria-valuemin={0}
				aria-valuemax={Math.round(total)}
				aria-valuenow={Math.round(time)}
				aria-valuetext={t('player.time', {
					time: formatDuration(time),
					total: formatDuration(total)
				})}
				onpointerdown={(e) => {
					if (e.button !== 0) return;
					dragging = true;
					e.currentTarget.setPointerCapture(e.pointerId);
					seekTo(fracAt(e) * total);
				}}
				onpointermove={(e) => {
					if (e.pointerType === 'mouse') hover = fracAt(e);
					if (dragging) seekTo(fracAt(e) * total);
				}}
				onpointerup={() => (dragging = false)}
				onpointercancel={() => (dragging = false)}
				onpointerleave={() => (hover = null)}
				{onkeydown}
			>
				<canvas {@attach draw}></canvas>
				{#if hover !== null}
					<span class="tip mono" style:left={`${hover * 100}%`}>
						{formatDuration(hover * total)}
					</span>
				{/if}
			</div>
			<div class="times mono" aria-hidden="true">
				<span class="now">{formatDuration(time)}</span>
				<span>{formatDuration(total)}</span>
			</div>
		</div>
	{/if}
</div>

<style>
	.player {
		display: flex;
		align-items: center;
		gap: 14px;
		min-width: 0;
		--wave-played: #d6ff3c;
		--wave-dim: rgba(214, 255, 60, 0.55);
		--wave-ahead: rgba(214, 255, 60, 0.32);
		--wave-rest: #3d3d47;
	}
	.player.failed audio {
		width: 100%;
		height: 40px;
	}
	.play {
		flex: none;
		width: 50px;
		height: 50px;
		padding: 0;
		display: grid;
		place-items: center;
		border-radius: 50%;
		border: none;
		background: var(--text);
		color: var(--bg);
		box-shadow:
			0 0 0 1px rgba(255, 255, 255, 0.12),
			0 8px 22px -8px rgba(0, 0, 0, 0.9);
		transition:
			background 0.2s,
			box-shadow 0.25s,
			transform 0.15s var(--ease-out);
	}
	.play:hover:not(:disabled) {
		background: #ffffff;
		transform: scale(1.05);
	}
	.playing .play,
	.playing .play:hover:not(:disabled) {
		background: var(--signal);
		color: var(--signal-ink);
		box-shadow:
			0 0 0 1px rgba(214, 255, 60, 0.5),
			0 8px 22px -8px rgba(0, 0, 0, 0.9);
	}
	.play svg {
		width: 22px;
		height: 22px;
		fill: currentColor;
	}
	.track {
		flex: 1;
		min-width: 0;
		display: grid;
		gap: 2px;
	}
	.wave {
		position: relative;
		height: 52px;
		cursor: pointer;
		touch-action: none;
		border-radius: 8px;
	}
	.wave:focus-visible {
		outline-offset: 4px;
	}
	.wave.loading {
		opacity: 0.7;
	}
	canvas {
		display: block;
		width: 100%;
		height: 100%;
	}
	.tip {
		position: absolute;
		top: -22px;
		transform: translateX(-50%);
		padding: 1px 6px;
		border-radius: 5px;
		background: var(--text);
		color: var(--bg);
		font-size: 0.7rem;
		font-weight: 600;
		pointer-events: none;
		white-space: nowrap;
	}
	.times {
		display: flex;
		justify-content: space-between;
		font-size: 0.72rem;
		color: var(--faint);
	}
	.now {
		color: var(--muted);
	}
	.playing .now {
		color: var(--signal);
	}
</style>
