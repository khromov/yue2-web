<!--
	A take a little earlier or later, by ear: for a recording whose delay was guessed, a file that
	begins with a breath, music whose beat was not found. What the model made can also be off the
	tempo: then a little faster or slower. Heard while it is moved.
-->
<script lang="ts">
	import type { Take } from '../../model';
	import { studio } from '../../state/studio.svelte';
	import { fixed } from '../../../i18n/i18n.svelte';
	import { commonTexts } from '../../i18n/common';
	import { timingTexts } from '../../i18n/timing';
	import IconButton from '../kit/IconButton.svelte';
	import Popover from '../kit/Popover.svelte';

	let { take, name }: { take: Take; name: string } = $props();

	const { t } = timingTexts;
	const { t: c } = commonTexts;
	const { transport, intake, edits } = studio;
	let open = $state(false);
	/** ms it was moved by since this was opened. */
	let moved = $state(0);
	const STEPS = [-10, -1, 1, 10] as const;

	/** Percent. */
	const SPEEDS = [-0.5, -0.1, 0.1, 0.5] as const;
	/** Percent it is to be faster by, and not yet is. */
	let faster = $state(0);
	let applying: ReturnType<typeof setTimeout> | undefined;

	/** All stems of the song are stretched for it: once, after the last of some presses. */
	function speed(by: number) {
		faster += by;
		clearTimeout(applying);
		applying = setTimeout(apply, 600);
	}
	function apply() {
		clearTimeout(applying);
		if (faster) edits.speedTake(take.id, 1 + faster / 100);
		faster = 0;
	}

	const made = $derived('songId' in take.origin);
	const latency = $derived(take.origin.type === 'recording' ? take.origin.latency : null);
	const ms = (seconds: number) => Math.round(seconds * 1000);
	const heard = $derived(transport.isAuditioned(take.id));

	function nudge(by: number) {
		if (studio.edits.nudgeTake(take.id, by / 1000)) moved += by;
	}
</script>

<Popover
	label={t('timing.of', { take: name })}
	bind:open
	align="end"
	onclose={() => {
		apply();
		edits.end();
		moved = 0;
	}}
>
	{#snippet trigger(props)}
		<button
			type="button"
			class="value"
			disabled={!studio.canEdit}
			aria-label={t('timing.of', { take: name })}
			{...props}
		>
			{t('timing.title')}
		</button>
	{/snippet}
	<div class="timing">
		<h3>{t('timing.title')}</h3>
		<p>
			{made
				? t('timing.song')
				: latency === null
					? t('timing.noteFile')
					: t('timing.note', { ms: ms(latency) })}
		</p>
		<p class="about">{t('timing.ms')}</p>
		<div class="keys">
			<span class="side">{t('timing.earlier')}</span>
			{#each STEPS as by (by)}
				<button
					type="button"
					aria-label={by < 0 ? t('timing.earlierBy', { ms: -by }) : t('timing.laterBy', { ms: by })}
					onclick={() => nudge(by)}
				>
					{by < 0 ? `−${-by}` : `+${by}`}
				</button>
			{/each}
			<span class="side">{t('timing.later')}</span>
		</div>
		{#if made}
			<p class="about">{t('timing.speed')}</p>
			<div class="keys percent">
				<span class="side">{t('timing.slower')}</span>
				{#each SPEEDS as by (by)}
					{@const percent = fixed(Math.abs(by), 1)}
					<button
						type="button"
						aria-label={by < 0
							? t('timing.slowerBy', { percent })
							: t('timing.fasterBy', { percent })}
						onclick={() => speed(by)}
					>
						{by < 0 ? '−' : '+'}{percent} %
					</button>
				{/each}
				<span class="side">{t('timing.faster')}</span>
			</div>
		{/if}
		<div class="foot">
			<IconButton
				icon={heard ? 'stop' : 'play'}
				face
				label={heard ? c('stop') : t('timing.listen')}
				onclick={() => transport.listen({ type: 'take', takeId: take.id, alone: false })}
			/>
			<span class="moved" role="status">
				{moved === 0
					? t('timing.unmoved')
					: moved < 0
						? t('timing.movedEarlier', { ms: -moved })
						: t('timing.movedLater', { ms: moved })}
			</span>
		</div>
		{#if moved && latency !== null && intake.input}
			<button type="button" class="small keep" onclick={() => intake.setLatency(latency)}>
				{t('timing.useForAll')}
			</button>
		{/if}
	</div>
</Popover>

<style>
	.value {
		height: var(--control);
		padding: 0 8px;
		border-color: transparent;
		background: none;
		box-shadow: none;
		font-size: 0.78rem;
		font-weight: 550;
		color: var(--muted);
		white-space: nowrap;
	}
	.value:hover:not(:disabled) {
		border-color: transparent;
		background: var(--panel-3);
		color: var(--text);
	}
	.timing {
		width: 300px;
	}
	p {
		margin: 6px 0 14px;
		font-size: 0.8rem;
		line-height: 1.5;
		color: var(--muted);
	}
	.keys {
		display: flex;
		align-items: center;
		gap: 5px;
	}
	.keys button {
		flex: 1;
		height: 34px;
		padding: 0;
		font-family: var(--mono);
		font-size: 0.8rem;
		font-weight: 500;
	}
	.side {
		font-size: 0.76rem;
		color: var(--faint);
	}
	.foot {
		display: flex;
		align-items: center;
		gap: 11px;
		margin-top: 12px;
		font-size: 0.8rem;
		color: var(--muted);
	}
	.about {
		margin: 14px 0 6px;
		font-weight: 600;
	}
	.percent button {
		font-size: 0.72rem;
	}
	.keep {
		width: 100%;
		margin-top: 12px;
	}
</style>
