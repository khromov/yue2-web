<script lang="ts">
	import { createSubscriber } from 'svelte/reactivity';
	import { external, fixed, show, shownInEnglish, t } from '../i18n/i18n.svelte';
	import type { KernelKind } from '../yue2/backend';
	import { app, type StageState } from './app.svelte';
	import Bars from './Bars.svelte';
	import { formatBytes, formatDuration } from './format';

	const everyQuarter = createSubscriber((tick) => {
		const id = setInterval(tick, 250);
		return () => clearInterval(id);
	});
	// A new run starts its clock at once, not at the next tick (a run that fails validation never ticks)
	const now = $derived.by(() => {
		void app.run?.startedAt;
		if (app.busy) everyQuarter();
		return performance.now();
	});

	const run = $derived(app.run);
	const elapsed = $derived(run ? (now - run.startedAt) / 1000 : 0);
	// Pro mode names the parts at work and counts tokens and steps; simple mode says what happens
	// to the song, with the same stages and progress
	const pro = $derived(app.mode === 'pro');
	let showLog = $state(false);
	let panel: HTMLElement | undefined = $state();

	const active = $derived(run?.stages.find((s) => s.status === 'active'));
	const activeIndex = $derived(run && active ? run.stages.indexOf(active) : -1);
	/** The stage a failed run stopped at, named in words (not by its colour alone). */
	const stopped = $derived(run?.stages.find((s) => s.status === 'failed'));
	const stoppedIndex = $derived(run && stopped ? run.stages.indexOf(stopped) : -1);
	const failed = $derived(!!run?.error && !run.cancelled);
	const phase = $derived(
		!run ? 'idle' : !run.finished ? 'live' : run.error ? (failed ? 'error' : 'stopped') : 'done'
	);
	/** Rough share of the run behind us: finished stages plus the active one's own progress. */
	const progress = $derived.by(() => {
		if (!run) return 0;
		if (run.finished && !run.error) return 1;
		let p = 0;
		for (const s of run.stages)
			p += s.status === 'done' ? 1 : s.status === 'active' ? pct(s) / 100 : 0;
		return p / Math.max(1, run.stages.length);
	});

	let lastStart = 0;
	/** On a single column the stage sits below the form: bring it into view when a song starts. */
	function showStart(stage: HTMLElement) {
		if (!run || run.startedAt === lastStart) return;
		lastStart = run.startedAt;
		if (run.kind !== 'generate' || !matchMedia('(max-width: 1023px)').matches) return;
		const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
		requestAnimationFrame(() =>
			stage.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' })
		);
	}

	function pct(s: StageState): number {
		if (s.status === 'done') return 100;
		return s.total > 0 ? Math.min(100, (100 * s.done) / s.total) : 0;
	}

	function stageName(stage: StageState['stage']): string {
		return pro ? t(`stage.${stage}`) : t(`simpleStage.${stage}`);
	}

	function detail(s: StageState): string {
		const secs = ((s.status === 'done' ? s.endedAt : now) - s.startedAt) / 1000;
		if (s.status === 'pending' || s.status === 'failed') return '';
		if (s.unit === 'bytes' && s.total > 0) {
			const rate = s.done / Math.max(secs, 0.001);
			const tail =
				s.status === 'active' && s.done < s.total
					? ` · ${t('unit.perSecond', { value: formatBytes(rate) })}`
					: '';
			return `${formatBytes(s.done)} / ${formatBytes(s.total)}${tail}`;
		}
		if (!pro) return plainDetail(s, secs);
		if ((s.unit === 'tokens' || s.unit === 'evals' || s.unit === 'frames') && s.done > 0) {
			const rate = s.done / Math.max(secs, 0.001);
			if (s.unit === 'tokens') {
				const parts = [
					t('run.tokens', { count: s.done }),
					t('unit.perSecond', { value: fixed(rate, 1) })
				];
				if (s.stage === 'music')
					parts.push(t('run.musicSeconds', { seconds: fixed(s.done / 25, 1) }));
				parts.push(t('run.upTo', { total: s.total }));
				return parts.join(' · ');
			}
			const count = `${num(s.done)} / ${num(s.total)}`;
			if (s.unit === 'evals') {
				const each = t('run.each', { seconds: fixed(secs / s.done, 2) });
				const eta =
					s.status === 'active'
						? ` · ${t('run.left', { time: formatDuration((s.total - s.done) / rate) })}`
						: '';
				return `${count} · ${each}${eta}`;
			}
			return count;
		}
		return s.status === 'done' && secs > 0.05 ? formatDuration(secs) : '';
	}

	/** Simple mode: the seconds of music written and the time the sound needs, not tokens or steps. */
	function plainDetail(s: StageState, secs: number): string {
		if (s.status === 'active' && s.done > 0) {
			if (s.stage === 'music') return t('run.musicSeconds', { seconds: fixed(s.done / 25, 1) });
			if (s.unit === 'evals') {
				const rate = s.done / Math.max(secs, 0.001);
				return t('run.left', { time: formatDuration((s.total - s.done) / rate) });
			}
			return '';
		}
		return s.status === 'done' && secs > 0.05 ? formatDuration(secs) : '';
	}

	const num = (n: number) => fixed(n, 0);

	/** The kernels of a part of the model: "f16", "fast + exact". */
	const kinds = (used: KernelKind[]) =>
		used
			.map((k) => (k === 'f16' ? k : t(k === 'fast' ? 'run.kernelFast' : 'run.kernelExact')))
			.join(' + ');
</script>

{#if run}
	<section
		bind:this={panel}
		{@attach showStart}
		class="runpanel {phase}"
		aria-label={t('run.region')}
		aria-busy={!run.finished}
		tabindex="-1"
	>
		{#if !run.finished || run.remote}
			<div class="top">
				{#if run.remote}
					<p class="remote">
						<span class={['led', { on: !run.finished }]} aria-hidden="true"></span>
						{t('run.remote')}
					</p>
				{/if}
				{#if !run.finished}
					<button type="button" class="small danger" onclick={() => app.cancel()}>
						{t('run.cancel')}
					</button>
				{/if}
			</div>
		{/if}

		<div class="hero">
			<div class="what" aria-live="polite">
				<h2>
					{#if !run.finished}
						{t(run.kind === 'plan' ? 'run.writingScore' : 'run.makingSong')}
					{:else if run.error}
						{run.cancelled ? t('run.stopped') : t('run.failed')}
					{:else}
						{t('run.done')}
					{/if}
				</h2>
				<p class="now-stage">
					{#if active}
						<span class="mono step">{activeIndex + 1}/{run.stages.length}</span>
						{stageName(active.stage)}
					{:else if stopped}
						<span class="mono step">{stoppedIndex + 1}/{run.stages.length}</span>
						{stageName(stopped.stage)}
					{:else if run.remote && !run.finished}
						<!-- before the server's GPU takes it: the place in its queue -->
						{#if run.remote.phase === 'connecting'}
							{t('run.remoteConnecting')}
						{:else if run.remote.phase === 'running'}
							<!-- taken, before its first stage (the server may still be starting its GPU) -->
							{t('run.remoteStarting')}
						{:else if run.remote.ahead > 0}
							{t('run.remoteAhead', { count: run.remote.ahead })}
						{:else}
							{t('run.remoteNext')}
						{/if}
					{:else if phase === 'done'}
						{t(run.kind === 'plan' ? 'run.scoreReady' : 'run.takeBelow')}
					{:else}
						&nbsp;
					{/if}
				</p>
			</div>
			<div class="clock" role="timer" aria-label={t('run.elapsed')}>
				<span class="lcd">{formatDuration(elapsed)}</span>
			</div>
		</div>

		<div class="viz">
			<Bars
				count={72}
				{progress}
				live={phase === 'live'}
				seed={run.kind === 'plan' ? 3 : 11}
				tone={phase === 'error' ? 'error' : 'signal'}
			/>
		</div>

		{#if failed && run.error}
			<div class="notice error">
				<span class="led bad"></span><span
					class="message"
					lang={shownInEnglish(run.error) ? 'en' : undefined}
				>
					{show(run.error)}
				</span>
				{#if app.canRetry}
					<!-- the button goes with the failure: the focus stays on the panel, not the page -->
					<button
						type="button"
						class="small retry"
						onclick={() => {
							panel?.focus();
							void app.retry();
						}}
					>
						{t('run.tryAgain')}
					</button>
				{/if}
			</div>
		{/if}

		{#snippet chain()}
			<ol class="stages">
				{#each run!.stages as s (s.stage)}
					<li class={s.status}>
						<span class="node" aria-hidden="true"></span>
						<div class="body">
							<div class="line">
								<span class="name">{stageName(s.stage)}</span>
								<span class="detail mono">{detail(s)}</span>
							</div>
							{#if s.status === 'active'}
								<!-- the engine's own line, Pro mode's: only when it says more than the stage's
								     name (a file, a graph, a retry, a replay) -->
								{#if pro && s.detail && s.detail !== s.label}<div
										class="sub mono"
										lang={shownInEnglish({ text: s.detail }) ? 'en' : undefined}
									>
										{external(s.detail)}
									</div>{/if}
								<div class={['bar', { indeterminate: s.total === 0 }]}>
									<span style:width="{pct(s)}%"></span>
								</div>
							{/if}
						</div>
					</li>
				{/each}
			</ol>
			{#if pro && run!.kernels}
				{@const k = run!.kernels}
				<p class="kernels">
					<span>{t('run.kernels')}</span>
					{#if k.use === 'fast'}
						<span>{t('run.kernelsMusic')} <span class="mono">{kinds(k.music)}</span></span>
						<span>{t('run.kernelsSound')} <span class="mono">{kinds(k.sound)}</span></span>
						<span>{t('run.kernelsDecoder')} <span class="mono">{kinds(k.decoder)}</span></span>
					{:else if k.use === 'off'}
						<span>{t('run.kernelsOff')}</span>
					{:else if k.use === 'untimed'}
						<span>{t('run.kernelsUntimed')}</span>
					{:else}
						<span>{t('run.kernelsUnfit')}</span>
					{/if}
				</p>
			{/if}
		{/snippet}

		{#if phase === 'done'}
			<details class="chain">
				<summary class="disclose">{t('run.allStages', { count: run.stages.length })}</summary>
				{@render chain()}
			</details>
		{:else}
			{@render chain()}
		{/if}

		{#if run.scoreText && (app.mode === 'simple' || run.kind === 'generate')}
			<details class="score-preview" open={!run.finished}>
				<summary class="disclose">{t('run.scorePreview')}</summary>
				<pre class="mono">{run.scoreText}</pre>
			</details>
		{/if}

		{#if run.log.length}
			<div>
				<button type="button" class="ghost small" onclick={() => (showLog = !showLog)}>
					{t(showLog ? 'run.hideLog' : 'run.showLog', { count: run.log.length })}
				</button>
				{#if showLog}
					<pre class="log mono" lang="en">{run.log.join('\n')}</pre>
				{/if}
			</div>
		{/if}
	</section>
{/if}

<style>
	.runpanel {
		position: relative;
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: 16px;
		padding: 22px;
		border-radius: var(--radius);
		border: 1px solid var(--line);
		background: linear-gradient(180deg, #141418, #0f0f12);
		box-shadow:
			inset 0 1px 0 rgba(255, 255, 255, 0.05),
			var(--shadow-lift);
		scroll-margin-top: 14px;
		overflow: hidden;
	}
	.runpanel.live {
		border-color: var(--signal-line);
	}
	.runpanel.error {
		border-color: rgba(255, 111, 111, 0.35);
		background: linear-gradient(180deg, #1a1214, #0f0f12);
	}
	.top {
		display: flex;
		align-items: center;
		gap: 12px;
		margin-bottom: -8px;
	}
	.top button {
		margin-left: auto;
	}
	.remote {
		display: flex;
		align-items: center;
		gap: 8px;
		min-width: 0;
		font-size: 0.82rem;
		color: var(--muted);
	}
	.hero {
		display: flex;
		justify-content: space-between;
		align-items: flex-end;
		gap: 16px;
		flex-wrap: wrap;
	}
	.what {
		min-width: 0;
		flex: 1 1 220px;
	}
	h2 {
		font-size: clamp(1.35rem, 2.4vw, 1.75rem);
		font-weight: 700;
		letter-spacing: -0.02em;
	}
	.now-stage {
		margin-top: 8px;
		color: var(--muted);
		font-size: 0.92rem;
		display: flex;
		align-items: center;
		gap: 9px;
	}
	.step {
		font-size: 0.7rem;
		padding: 1px 7px;
		border-radius: 6px;
		border: 1px solid var(--line-2);
		color: var(--text);
	}
	.clock {
		flex: none;
		padding: 6px 14px 4px;
		border-radius: 12px;
		background: #070708;
		border: 1px solid var(--line);
		box-shadow: inset 0 2px 10px rgba(0, 0, 0, 0.8);
	}
	.clock .lcd {
		display: block;
		font-size: clamp(2.2rem, 4.4vw, 3rem);
		line-height: 1;
		color: var(--signal);
	}
	.done .clock .lcd,
	.stopped .clock .lcd {
		color: var(--text);
	}
	.error .clock .lcd {
		color: var(--err);
	}
	.viz {
		height: 64px;
		padding: 0 2px;
		transition:
			height 0.4s var(--ease-out),
			opacity 0.4s;
	}
	.done .viz,
	.stopped .viz {
		height: 36px;
		opacity: 0.6;
	}
	.chain summary {
		font-size: 0.82rem;
		color: var(--muted);
		width: max-content;
	}
	.chain .stages {
		margin-top: 10px;
	}

	.stages {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
	}
	.stages li {
		position: relative;
		display: grid;
		grid-template-columns: 20px minmax(0, 1fr);
		gap: 12px;
		align-items: start;
		padding: 6px 0;
	}
	/* the signal chain between the stages */
	.stages li:not(:last-child)::before {
		content: '';
		position: absolute;
		left: 9px;
		top: 22px;
		bottom: -8px;
		width: 2px;
		background: var(--line);
	}
	.stages li.done:not(:last-child)::before {
		background: rgba(214, 255, 60, 0.35);
	}
	.node {
		position: relative;
		z-index: 1;
		width: 12px;
		height: 12px;
		margin: 5px 4px;
		border-radius: 50%;
		background: var(--bg);
		border: 2px solid var(--line-2);
	}
	.active .node {
		border-color: var(--signal);
		background: var(--signal);
		box-shadow:
			0 0 0 4px rgba(214, 255, 60, 0.16),
			0 0 14px rgba(214, 255, 60, 0.8);
		animation: led-pulse 1.4s ease-in-out infinite;
	}
	.done .node {
		border-color: var(--signal-2);
		background: var(--signal-2);
	}
	/* a diamond: told apart from the round done and pending nodes without the colour */
	.failed .node {
		border-color: var(--err);
		background: var(--err);
		border-radius: 2px;
		transform: rotate(45deg) scale(0.85);
	}
	.failed .name {
		color: var(--err);
	}
	/* the button wraps below a message too long to share its line (a URL breaks anywhere) */
	.notice.error {
		flex-wrap: wrap;
	}
	.notice .message {
		flex: 1 1 14rem;
		min-width: 0;
		overflow-wrap: anywhere;
	}
	.notice .retry {
		flex: none;
		margin: -3px 0 -3px auto;
	}
	.runpanel:focus:not(:focus-visible) {
		outline: none;
	}
	.line {
		display: flex;
		justify-content: space-between;
		align-items: baseline;
		gap: 4px 12px;
		flex-wrap: wrap;
	}
	.name {
		font-weight: 600;
		font-size: 0.9rem;
	}
	.pending .name {
		color: var(--faint);
		font-weight: 500;
	}
	.done .name {
		color: var(--muted);
	}
	.active .name {
		color: var(--text);
	}
	.detail {
		font-size: 0.72rem;
		color: var(--faint);
	}
	.active .detail {
		color: var(--signal);
	}
	.sub {
		font-size: 0.7rem;
		color: var(--faint);
		margin: 2px 0 6px;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.bar {
		margin-top: 7px;
	}
	/* under the stages, in line with their names */
	.kernels {
		display: flex;
		flex-wrap: wrap;
		gap: 2px 14px;
		margin: 0 0 0 32px;
		font-size: 0.72rem;
		color: var(--faint);
	}
	.chain .kernels {
		margin-top: 8px;
	}
	.kernels .mono {
		color: var(--muted);
	}
	pre {
		margin: 8px 0 0;
		background: #070708;
		border: 1px solid var(--line);
		border-radius: var(--radius-s);
		padding: 12px;
		font-size: 0.74rem;
		line-height: 1.55;
		color: var(--muted);
		max-height: 180px;
		overflow: auto;
		white-space: pre-wrap;
	}
	.score-preview summary {
		font-size: 0.82rem;
		color: var(--muted);
		width: max-content;
	}
	@media (min-width: 1024px) {
		/* stay in view while the song is being made */
		.runpanel.live {
			position: sticky;
			top: 16px;
			z-index: 5;
			/* short enough that its headline and clock stay in view even at the foot of the page */
			max-height: calc(100vh - 180px);
			overflow-y: auto;
			scrollbar-width: thin;
			scrollbar-color: var(--line-2) transparent;
		}
	}
	@media (max-width: 520px) {
		.runpanel {
			padding: 16px;
		}
		.viz {
			height: 48px;
		}
	}
</style>
