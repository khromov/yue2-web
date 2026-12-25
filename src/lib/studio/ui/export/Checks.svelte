<!--
	What to look at before a file is made (checks.ts), each a way to the place where it is put right.
	Nothing here stops anybody.
-->
<script lang="ts">
	import { exportTexts } from '../../i18n/export';
	import type { Run } from '../../make/jobs';
	import { studio } from '../../state/studio.svelte';
	import { staleText } from '../../state/texts';
	import Icon from '../kit/Icon.svelte';
	import type { IconName } from '../kit/icons';
	import { placeOf, type Check } from './checks';
	import { sectionNames, trackNames } from '../shared/names';
	import { listed } from './parts';

	let { checks }: { checks: readonly Check[] } = $props();

	const { t } = exportTexts;
	/** Shown before the rest is asked for. */
	const FIRST = 3;
	let all = $state(false);
	const shown = $derived(all || checks.length <= FIRST + 1 ? checks : checks.slice(0, FIRST));

	const names = $derived(sectionNames(studio.project.sections));
	const indices = (ids: readonly string[]) =>
		ids.map((id) => studio.project.sections.findIndex((s) => s.id === id)).filter((i) => i >= 0);
	const sectionsText = (ids: readonly string[]) => listed(indices(ids).map((i) => names[i]));
	const tracks = $derived(trackNames(studio.project.tracks));
	const tracksText = (ids: readonly string[]) =>
		listed(studio.project.tracks.filter((x) => ids.includes(x.id)).map((x) => tracks[x.id]));

	function textOf(c: Check): string {
		switch (c.type) {
			case 'lost':
				return t('check.lost', { stems: tracksText(c.trackIds) });
			case 'solo':
				return t('check.solo', { stems: tracksText(c.trackIds) });
			case 'muted':
				return t('check.muted', { stems: tracksText(c.trackIds) });
			case 'making':
				return t('check.making');
			case 'silent':
				return t(c.guide ? 'check.silentGuide' : 'check.silent', {
					sections: sectionsText(c.sectionIds)
				});
			case 'stale':
				return t('check.stale', {
					sections: sectionsText(c.sectionIds),
					what: listed(c.reasons.map(staleText))
				});
			case 'open':
				return t('check.open', { sections: sectionsText(c.sectionIds) });
			case 'chordless':
				return t('check.chordless', { sections: sectionsText(c.sectionIds) });
		}
	}

	const SIGNS: Partial<Record<Check['type'], IconName>> = {
		solo: 'solo',
		muted: 'mute',
		making: 'queue'
	};

	/** The first of the sections and those that follow it. */
	function firstRun(ids: readonly string[]): Run | null {
		const found = indices(ids);
		if (!found.length) return null;
		let last = found[0];
		while (found.includes(last + 1)) last++;
		return { first: found[0], last };
	}

	function go(c: Check) {
		if ('sectionIds' in c) studio.view.selectRun(firstRun(c.sectionIds));
		else if (c.type === 'lost') studio.view.selectClip(c.clipId);
		else if ('trackIds' in c) studio.view.selectTrack(c.trackIds[0]);
		studio.view.setTab(placeOf(c));
	}
</script>

{#if checks.length}
	<section class="checks">
		<h3 class="sr">{t('checks')}</h3>
		<ul>
			{#each shown as c, i (i)}
				<li>
					<button type="button" onclick={() => go(c)}>
						<span class={['sign', { quiet: c.type === 'making' || c.type === 'muted' }]}>
							<Icon name={SIGNS[c.type] ?? 'warning'} size={17} />
						</span>
						<span class="text">{textOf(c)}</span>
						<span class="to">{t(`to.${placeOf(c)}`)}<Icon name="next" size={14} /></span>
					</button>
				</li>
			{/each}
		</ul>
		{#if shown.length < checks.length}
			<button type="button" class="ghost small" onclick={() => (all = true)}>
				{t('checksMore', { count: checks.length - shown.length })}
			</button>
		{/if}
	</section>
{/if}

<style>
	ul {
		margin: 0;
		padding: 0;
		list-style: none;
	}
	li + li {
		border-top: 1px solid var(--line);
	}
	li button {
		display: grid;
		grid-template-columns: 17px minmax(0, 1fr) auto;
		align-items: start;
		gap: 10px;
		width: 100%;
		padding: 7px 8px 7px 2px;
		border: 0;
		border-radius: 6px;
		background: none;
		box-shadow: none;
		text-align: left;
		font-size: 0.84rem;
		font-weight: 450;
		line-height: 1.45;
	}
	li button:hover:not(:disabled) {
		background: var(--panel-2);
	}
	li button:active:not(:disabled) {
		transform: none;
	}
	.sign {
		padding-top: 2px;
		color: var(--warn);
	}
	.sign.quiet {
		color: var(--muted);
	}
	.text {
		text-wrap: pretty;
	}
	.to {
		display: inline-flex;
		align-items: center;
		gap: 3px;
		font-size: 0.8rem;
		line-height: 1.55;
		color: var(--muted);
	}
	li button:hover .to {
		color: var(--text);
	}
	.ghost {
		margin: 2px 0 0 18px;
	}
	.sr {
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip-path: inset(50%);
	}
</style>
