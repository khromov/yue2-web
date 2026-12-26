<!-- The left end of a lane: which track it is, mute and solo, its level, and the rest in a menu. -->
<script lang="ts">
	import { tick } from 'svelte';
	import { commonTexts } from '../../i18n/common';
	import { stemsTexts } from '../../i18n/stems';
	import type { Track } from '../../model';
	import { studio } from '../../state/studio.svelte';
	import Icon from '../kit/Icon.svelte';
	import { underPointer } from '../kit/popover';
	import IconButton from '../kit/IconButton.svelte';
	import Menu from '../kit/Menu.svelte';
	import type { MenuEntry } from '../kit/menu';
	import { stemIcon } from '../kit/stems';
	import LaneLevel from './LaneLevel.svelte';
	import { nameEnds } from './names';
	import { trackNames } from '../shared/names';

	let {
		track,
		index,
		count,
		chosen,
		onchoose,
		onremove
	}: {
		track: Track;
		index: number;
		count: number;
		chosen: boolean;
		onchoose: () => void;
		onremove: () => void;
	} = $props();

	const { t } = stemsTexts;
	const { t: c } = commonTexts;
	const name = $derived(trackNames(studio.project.tracks)[track.id]);
	const [start, end] = $derived(nameEnds(name));
	const locked = $derived(!studio.canEdit);

	let renaming = $state(false);
	let choose: HTMLButtonElement | undefined = $state();
	let at = $state<{ x: number; y: number } | null>(null);
	let pointed = $state(false);

	function rename() {
		if (!locked) renaming = true;
	}

	/** `text`: null leaves the name as it was. */
	function done(text: string | null) {
		if (!renaming) return;
		renaming = false;
		if (text !== null) studio.edits.setTrackName(track.id, text.trim());
		studio.edits.end();
	}

	/** What is recorded on it: Levels goes by that. */
	const onIt: MenuEntry[] = $derived([
		{ heading: t('lane.on') },
		...(['voice', 'instrument'] as const).map((on) => ({
			label: c(`on.${on}`),
			checked: track.on === on,
			disabled: locked,
			onselect: () => void studio.edits.setTrackOn(track.id, on)
		}))
	]);
	const entries: MenuEntry[] = $derived([
		{ label: c('rename'), icon: 'edit', disabled: locked, onselect: rename },
		{
			label: t('lane.up'),
			icon: 'up',
			disabled: locked || index === 0,
			onselect: () => studio.edits.moveTrack(track.id, index - 1)
		},
		{
			label: t('lane.down'),
			icon: 'down',
			disabled: locked || index === count - 1,
			onselect: () => studio.edits.moveTrack(track.id, index + 1)
		},
		{
			label: t('lane.only'),
			icon: 'solo',
			disabled: locked,
			onselect: () => studio.edits.setSolo(track.id, true, { only: true })
		},
		...(track.kind === 'recording' ? onIt : []),
		null,
		{
			label: t('lane.delete'),
			icon: 'trash',
			danger: true,
			disabled: locked,
			onselect: onremove
		}
	]);
</script>

<!-- the menu is on the key beside the name too -->
<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
	class={['head', { chosen }]}
	data-head
	oncontextmenu={underPointer((point) => {
		at = point;
		pointed = true;
	})}
>
	<div class="who">
		{#if renaming}
			<span class="sign"><Icon name={stemIcon(track.kind)} size={17} /></span>
			<input
				type="text"
				value={track.name}
				placeholder={c(`stem.${track.kind}`)}
				aria-label={t('lane.name')}
				maxlength="60"
				autocomplete="off"
				{@attach (field: HTMLInputElement) => field.select()}
				onblur={(e) => done(e.currentTarget.value)}
				onkeydown={(e) => {
					e.stopPropagation();
					if (e.key === 'Enter') done(e.currentTarget.value);
					else if (e.key === 'Escape') done(null);
					else return;
					void tick().then(() => choose?.focus());
				}}
			/>
		{:else}
			<button
				bind:this={choose}
				type="button"
				class="name"
				aria-pressed={chosen}
				title={name}
				onclick={onchoose}
				ondblclick={rename}
			>
				<span class="sign"><Icon name={stemIcon(track.kind)} size={17} /></span>
				<span class="text">
					<span class="start">{start}</span>{#if end}<span class="end">{end}</span>{/if}
				</span>
			</button>
			<span class="more">
				<Menu label={name} {entries}>
					{#snippet trigger(props)}
						<IconButton {...props} size="s" icon="more" label={t('lane.more', { name })} />
					{/snippet}
				</Menu>
			</span>
		{/if}
	</div>
	<div class="how">
		<IconButton
			size="s"
			tone="quiet"
			label={t('lane.mute', { name })}
			pressed={track.mute}
			disabled={locked}
			onclick={() => studio.edits.setMute(track.id, !track.mute)}
		>
			M
		</IconButton>
		<IconButton
			size="s"
			label={t('lane.solo', { name })}
			pressed={track.solo}
			disabled={locked}
			onclick={() => studio.edits.setSolo(track.id, !track.solo)}
		>
			S
		</IconButton>
		<LaneLevel
			label={t('lane.level', { name })}
			value={track.level}
			read={() => studio.transport.level(track.id)}
			running={studio.transport.playing}
			disabled={locked}
			oninput={(db: number) => studio.edits.setLevel(track.id, db)}
			onchange={() => studio.edits.end()}
		/>
	</div>
	<Menu label={name} {entries} {at} bind:open={pointed} />
</div>

<style>
	.head {
		display: grid;
		align-content: center;
		gap: 2px;
		min-width: 0;
		padding: 0 10px 0 9px;
		border-left: 3px solid var(--stem);
		border-right: 1px solid var(--line);
		background: var(--panel);
	}
	.head.chosen {
		background: var(--panel-3);
	}
	.who {
		position: relative;
		display: flex;
		align-items: center;
		gap: 2px;
		min-width: 0;
	}
	.sign {
		display: grid;
		color: var(--stem);
	}
	.name {
		flex: 1;
		display: flex;
		align-items: center;
		gap: 8px;
		min-width: 0;
		height: 26px;
		padding: 0 4px 0 2px;
		border: 0;
		border-radius: 6px;
		background: none;
		box-shadow: none;
		font-size: 0.84rem;
		text-align: left;
	}
	.name:hover:not(:disabled) {
		background: none;
		border-color: transparent;
	}
	.name:active:not(:disabled) {
		transform: none;
	}
	/* its end stays where there is no room: "Backing voc…, high" is not "Backing voc…, low" */
	.text {
		display: flex;
		min-width: 0;
		white-space: pre;
	}
	.start {
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.end {
		flex: none;
	}
	input {
		flex: 1;
		min-width: 0;
		height: 26px;
		margin: 0 4px 0 6px;
		padding: 0 6px;
		border-radius: 6px;
		font-size: 0.84rem;
	}
	.how {
		display: flex;
		align-items: center;
		gap: 2px;
		min-width: 0;
	}
	.how > :global(.level) {
		flex: 1;
		margin-left: 6px;
	}
	/* over the end of the name, for the pointer on the lane or the keyboard: the name has all the row */
	.more {
		position: absolute;
		top: 1px;
		right: 0;
		border-radius: 6px;
		background: var(--panel);
		box-shadow: -8px 0 8px var(--panel);
		opacity: 0;
	}
	.chosen .more {
		background: var(--panel-3);
		box-shadow: -8px 0 8px var(--panel-3);
	}
	.head:hover .more,
	.more:focus-within,
	.more:has(:global([aria-expanded='true'])) {
		opacity: 1;
	}
	@media (hover: none) {
		.more {
			opacity: 1;
		}
	}
</style>
