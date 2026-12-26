<!-- What the song is behind with, in words, and the one key that makes all of it. -->
<script lang="ts">
	import { commonTexts } from '../../i18n/common';
	import { stemsTexts } from '../../i18n/stems';
	import { studio } from '../../state/studio.svelte';
	import { refusalText } from '../../state/texts';
	import Icon from '../kit/Icon.svelte';
	import { ownBehind } from '../../make/stale';
	import { trackNames } from '../shared/names';
	import { goOf, whyNotGo } from '../song/go';
	import { reasonsText } from './texts';
	import type { Change } from './work';

	let {
		changes,
		names,
		whole
	}: {
		changes: readonly Change[];
		names: readonly string[];
		/** The panel is about the whole song: then they are named; else there is only the key. */
		whole: boolean;
	} = $props();

	const { t } = stemsTexts;
	/** More than these are a number. */
	const SHOWN = 4;
	const go = $derived(goOf(studio.project, studio.pending));
	const why = $derived(whyNotGo(studio.queue, go));
	/** How many sections the key makes: a stem of the person's own choice stays, and is not counted. */
	const count = $derived(
		go.what === 'changed' ? go.sections : go.what === 'first' ? studio.project.sections.length : 0
	);

	function words({ index, what, reasons }: Change): string {
		if (what !== 'changed') return t(`change.${what}`);
		const { tracks } = studio.project;
		const own = ownBehind(studio.project, index).map((x) => trackNames(tracks)[x.id]);
		return own.length
			? t('changes.own', { stems: own.join(', '), what: reasonsText(reasons) })
			: reasonsText(reasons);
	}
</script>

<section class={{ whole }} aria-label={t('changes.title')}>
	{#if whole}
		<h3>{t('changes.title')}</h3>
		<ul>
			{#each changes.slice(0, SHOWN) as change (change.index)}
				<li>
					<button
						type="button"
						onclick={() => {
							studio.view.selectClip(null);
							studio.view.selectRun({ first: change.index, last: change.index });
						}}
					>
						<b>{names[change.index]}</b>
						<span>{words(change)}</span>
					</button>
				</li>
			{/each}
		</ul>
		{#if changes.length > SHOWN}<p>{t('changes.more', { count: changes.length - SHOWN })}</p>{/if}
	{/if}
	{#if count}
		<button
			type="button"
			class={['make', { primary: whole }]}
			disabled={why !== null}
			title={why ? refusalText(why) : undefined}
			onclick={() => studio.makePending({ tune: studio.tunes.choice })}
		>
			<Icon name="again" size={16} />
			{commonTexts.t('make.changed', { count })}
		</button>
	{/if}
</section>

<style>
	section {
		display: grid;
		gap: 10px;
		padding: 10px 16px;
		border-top: 1px solid var(--line-2);
		background: var(--panel-2);
	}
	.whole {
		padding: 14px 16px 16px;
	}
	ul {
		display: grid;
		margin: 0 -8px;
		padding: 0;
		list-style: none;
	}
	li button {
		display: flex;
		align-items: baseline;
		gap: 10px;
		width: 100%;
		min-height: 24px;
		padding: 2px 8px;
		border: 0;
		border-radius: 6px;
		background: none;
		box-shadow: none;
		font-size: 0.8rem;
		font-weight: 400;
		text-align: left;
	}
	li button:hover:not(:disabled) {
		border-color: transparent;
		background: var(--panel-3);
	}
	b {
		flex: none;
		font-weight: 600;
	}
	li span {
		color: var(--muted);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	p {
		font-size: 0.8rem;
		color: var(--muted);
	}
	.make {
		display: flex;
		align-items: center;
		justify-content: center;
		gap: 8px;
		min-height: 38px;
	}
</style>
