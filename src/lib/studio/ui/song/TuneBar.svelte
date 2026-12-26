<!--
	What can be done with a section's tune while it is open: hear it, keep the guide or ask for
	another one, take it from a recording or a MIDI file, or let it go again.
-->
<script lang="ts">
	import { songTexts } from '../../i18n/song';
	import { commonTexts } from '../../i18n/common';
	import type { Section } from '../../model';
	import { studio } from '../../state/studio.svelte';
	import Icon from '../kit/Icon.svelte';
	import IconButton from '../kit/IconButton.svelte';
	import Menu from '../kit/Menu.svelte';
	import type { MenuEntry } from '../kit/menu';
	import { stemIcon } from '../kit/stems';
	import type { SectionTune } from '../../state/tunes.svelte';
	import { bringTune } from '../shared/bring.svelte';
	import { ACCEPT } from '../shared/files';
	import { hearsTune, hearTune } from './desk.svelte';
	import { tuneSources } from './sources';

	let {
		tune,
		section,
		start,
		onclose
	}: {
		tune: SectionTune;
		section: Section;
		/** Where the section begins, in beats of the song. */
		start: number;
		onclose: () => void;
	} = $props();

	const { t } = songTexts;
	const { t: c } = commonTexts;
	const id = $props.id();

	const own = $derived(tune.from === 'own');
	/** Another one than the voice there sings comes with another take only. */
	const made = $derived(tune.from === 'sung');
	const playing = $derived(hearsTune(section.id));
	const keep = (notes: SectionTune['notes']) => studio.edits.setTune(section.id, notes);
	const sources = $derived(tuneSources(studio.project, section.id));
	/** The take that is listened to for its notes, to become the tune once they are found. */
	let listening = $state<string | null>(null);
	const job = $derived(listening ? studio.queue.jobs.find((j) => j.id === listening) : undefined);

	$effect(() => {
		if (!job || job.active) return;
		const { order } = job;
		listening = null;
		if (job.status === 'done' && 'takeId' in order) studio.edits.useAsTune(order.takeId);
	});

	let files: HTMLInputElement;
	const entries: MenuEntry[] = $derived([
		...sources.map((s) => ({
			label: s.name || s.track || c(`stem.${s.kind}`),
			icon: stemIcon(s.kind),
			stem: s.kind,
			note: s.notes === null ? t('tune.fromSound') : t('tune.notes', { count: s.notes }),
			onselect: () => {
				if (s.notes !== null) studio.edits.useAsTune(s.takeId);
				else listening = studio.queue.findNotes(s.takeId)?.id ?? null;
			}
		})),
		...(sources.length ? [null] : []),
		{ label: t('tune.midi'), icon: 'midi' as const, onselect: () => files.click() },
		{
			label: t('tune.record'),
			icon: 'microphone' as const,
			note: t('tune.recordNote'),
			onselect: () => {
				studio.view.selectSection(section.id);
				studio.view.setTab('record');
			}
		}
	]);
</script>

<div class="tools">
	<IconButton
		icon={playing ? 'stop' : 'play'}
		label={playing ? c('stop') : t('tune.play')}
		face
		disabled={!tune.notes.length}
		onclick={() => hearTune(section, tune.notes)}
	/>
	<div class="words">
		<strong>{own ? t('tune.own') : t('tune.guide')}</strong>
		<span id="{id}-what">
			{own ? t('tune.ownText') : made ? t('tune.madeText') : t('tune.guideText')}
		</span>
	</div>
	<div class="keys">
		{#if job?.active}
			<span class="busy" role="status">{t('tune.listening')}</span>
			<button type="button" class="small" onclick={() => studio.queue.cancel(job.id)}>
				{c('cancel')}
			</button>
		{:else if studio.canEdit}
			{#if !own}
				{#if !made}
					<button type="button" class="small" onclick={() => studio.tunes.another(section.id)}>
						<Icon name="again" size={15} />{t('tune.another')}
					</button>
				{/if}
				<button
					type="button"
					class="small"
					disabled={!tune.notes.length}
					onclick={() => keep(tune.notes)}
				>
					<Icon name="keep" size={15} />{t('tune.keep')}
				</button>
			{/if}
			<Menu label={t('tune.from')} {entries} align="end">
				{#snippet trigger(props)}
					<button type="button" class="small" {...props}>
						{t('tune.from')}<Icon name="down" size={14} />
					</button>
				{/snippet}
			</Menu>
			{#if own}
				<IconButton icon="trash" label={t('tune.remove')} onclick={() => keep([])} />
			{/if}
		{/if}
		<IconButton icon="close" label={t('tune.close')} onclick={onclose} />
	</div>
</div>
<input
	bind:this={files}
	type="file"
	accept={ACCEPT.midi}
	hidden
	onchange={(e) => {
		const file = e.currentTarget.files?.[0];
		// the same one can be picked again
		e.currentTarget.value = '';
		if (file) void bringTune(file, start);
	}}
/>

<style>
	.tools {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: 8px 12px;
	}
	.words {
		flex: 1 1 220px;
		font-size: 0.78rem;
		line-height: 1.45;
		color: var(--muted);
	}
	.words strong {
		display: block;
		font-size: 0.84rem;
		font-weight: 620;
		color: var(--text);
	}
	.keys {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: 6px;
	}
	.keys .small {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		min-height: var(--control);
	}
	.busy {
		font-size: 0.8rem;
		color: var(--muted);
	}
</style>
