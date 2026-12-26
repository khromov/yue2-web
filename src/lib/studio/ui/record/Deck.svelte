<!--
	The big key and what happens before it records: clicks, a piece of the song, rounds. While it runs
	there is only what matters then: stop and keep, or throw it away.
-->
<script lang="ts">
	import { studio } from '../../state/studio.svelte';
	import { recordTexts } from '../../i18n/record';
	import { readOnlyText } from '../../state/texts';
	import Icon from '../kit/Icon.svelte';
	import IconButton from '../kit/IconButton.svelte';
	import Segmented from '../kit/Segmented.svelte';
	import Shortcut from '../kit/Shortcut.svelte';
	import { desk } from './desk.svelte';

	const { t } = recordTexts;
	const { setup, transport, view, intake } = studio;

	const why = $derived(
		studio.readOnly ? readOnlyText(studio.readOnly) : intake.unstored ? t('deck.unstored') : null
	);
	const busy = $derived(desk.phase === 'opening' || desk.phase === 'storing');
	const title = $derived(
		desk.live ? t('deck.stop') : desk.phase === 'opening' ? t('deck.opening') : t('deck.record')
	);
	const looping = $derived(transport.loop !== 'off' && !!view.run);
	const known = $derived(setup.values.input.deviceId !== '');
	const note = $derived.by(() => {
		if (why) return why;
		if (desk.phase === 'opening') return t('deck.allow');
		if (desk.phase === 'storing') return t('live.storing');
		if (desk.phase === 'counting') return t('deck.nothingYet');
		if (desk.live) return t('deck.keeps');
		if (desk.trying && intake.recording === 'armed') return t('deck.try');
		if (intake.problem?.code.startsWith('mic-')) return t('deck.noMic');
		if (intake.recording === 'closed' && !known) return t('deck.asks');
		if (!view.run) return t('deck.free');
		return looping ? t('deck.loops') : t('deck.once');
	});

	const barOptions = (kind: 'countIn' | 'preRoll') =>
		[0, 1, 2, 4].map((n) => ({
			value: n,
			label: n ? String(n) : t('deck.none'),
			note: n
				? kind === 'countIn'
					? t('deck.countInNote', { count: n })
					: t('deck.preRollNote', { count: n })
				: undefined
		}));
</script>

<div class="deck">
	<button
		type="button"
		class={['big', { live: desk.live, wait: busy }]}
		aria-label={title}
		aria-describedby="record-note"
		aria-disabled={why || busy ? true : undefined}
		onclick={() => {
			if (!why && !busy) void desk.toggle();
		}}
	>
		<i></i>
	</button>
	<div class="say">
		<span class="title" aria-hidden="true">
			{title}
			{#if !busy}<Shortcut keys={desk.live ? 'space' : 'r'} />{/if}
		</span>
		<span class="note" id="record-note">{note}</span>
	</div>
	<span class="end"></span>
	{#if desk.live}
		<button type="button" class="away" onclick={() => intake.discard()}>
			<Icon name="trash" size={16} />{t('deck.discard')}
		</button>
	{:else}
		<div class="setting">
			<span class="label">{t('deck.countIn')}</span>
			<Segmented
				label={t('deck.countInLabel')}
				size="s"
				options={barOptions('countIn')}
				value={setup.values.countIn}
				onchange={(countIn: number) => setup.set({ countIn })}
			/>
		</div>
		<div class="setting">
			<span class="label">{t('deck.preRoll')}</span>
			<Segmented
				label={t('deck.preRollLabel')}
				size="s"
				options={barOptions('preRoll')}
				value={setup.values.preRoll}
				disabled={looping}
				onchange={(preRoll: number) => setup.set({ preRoll })}
			/>
		</div>
		<div class="setting">
			<span class="label" aria-hidden="true">{t('deck.loop')}</span>
			<IconButton
				icon="loop"
				face
				label={t('deck.loopLabel')}
				pressed={looping}
				why={view.run ? null : t('deck.loopWhy')}
				onclick={() =>
					looping || !view.run ? transport.setLoop('off') : transport.loopOver(view.run)}
			/>
		</div>
	{/if}
</div>

<style>
	.deck {
		display: flex;
		align-items: center;
		gap: 20px;
		/* always the same: what it says changes under the pointer, its key doesn't move */
		height: 88px;
		padding: 0 18px 0 20px;
	}
	/* the one key of the page: a red lamp in a ring, a stop in it while it runs */
	.big {
		display: grid;
		place-items: center;
		flex: none;
		width: 62px;
		height: 62px;
		padding: 0;
		border: 2px solid var(--record);
		border-radius: 50%;
		background: var(--well);
	}
	.big:hover:not(:disabled) {
		border-color: #ff8b81;
		background: var(--stem-recording-fill);
	}
	.big i {
		width: 40px;
		height: 40px;
		border-radius: 50%;
		background: var(--record);
		transition:
			width 0.18s var(--ease-out),
			height 0.18s var(--ease-out),
			border-radius 0.18s var(--ease-out);
	}
	.big.live i {
		width: 22px;
		height: 22px;
		border-radius: 4px;
	}
	.big[aria-disabled] {
		opacity: 0.45;
		cursor: not-allowed;
	}
	.big.wait {
		cursor: progress;
	}
	.say {
		display: grid;
		gap: 3px;
		min-width: 0;
	}
	.title {
		display: flex;
		align-items: center;
		gap: 10px;
		font-family: var(--display);
		font-size: 1.02rem;
		font-weight: 650;
		letter-spacing: -0.01em;
	}
	.note {
		max-width: 38ch;
		font-size: 0.8rem;
		line-height: 1.4;
		color: var(--muted);
		text-wrap: pretty;
	}
	.end {
		flex: 1;
	}
	.setting {
		display: grid;
		flex: none;
		gap: 6px;
		justify-items: start;
	}
	.label {
		margin: 0;
		font-size: 0.74rem;
		font-weight: 550;
		color: var(--faint);
		white-space: nowrap;
	}
	.away {
		display: inline-flex;
		align-items: center;
		gap: 8px;
		height: 38px;
	}
	@media (max-width: 1100px) {
		.deck {
			gap: 14px;
			padding-inline: 14px;
		}
	}
	@media (max-height: 820px) {
		.deck {
			height: 76px;
		}
	}
</style>
