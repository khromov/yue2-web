<!--
	The way from the sheet to a song: how many takes, the key itself, what has to be downloaded first,
	and what is worth a look before. It is about what is selected, or what has changed. While it is made,
	how far it is; if that fails, why, and the way on.
-->
<script lang="ts">
	import { formatBytes } from '../../../ui/format';
	import { songTexts } from '../../i18n/song';
	import { commonTexts } from '../../i18n/common';
	import type { TuneChoice } from '../../make/tunes';
	import { SPLITTERS } from '../../separation/catalog';
	import { needsTune } from '../../make/tunes';
	import { SURE } from '../../make/run';
	import { studio } from '../../state/studio.svelte';
	import { storageInfo } from '../../store/storage-info';
	import { refusalText, wayText } from '../../state/texts';
	import Icon from '../kit/Icon.svelte';
	import IconButton from '../kit/IconButton.svelte';
	import Menu from '../kit/Menu.svelte';
	import Popover from '../kit/Popover.svelte';
	import ProgressBar from '../kit/ProgressBar.svelte';
	import Segmented from '../kit/Segmented.svelte';
	import { groupFor, openSettings } from '../settings/go.svelte';
	import {
		amountText,
		downloadOf,
		jobLine,
		partText,
		shareOf,
		takeText,
		waysOf,
		whyText
	} from '../shared/jobs';
	import { runName } from '../shared/names';
	import { takeWay } from '../shell/frame.svelte';
	import Behind from './Behind.svelte';
	import { toldHere } from '../shell/told-here.svelte';
	import { behindOf, goOf, whyNotGo } from './go';
	import { isBlank } from './forms';
	import * as place from './place.svelte';
	import { mattersOf, type Matter } from './problems';
	import { bytesFor, roomLeft } from './room';

	const { t } = songTexts;
	const { t: c } = commonTexts;
	const { queue, setup, view } = studio;

	const p = $derived(studio.project);
	const go = $derived(goOf(p, studio.pending, view.run));
	/** Some sections and not the song. */
	const some = $derived(go.what === 'changed' || (go.what === 'again' && go.run !== null));
	const which = $derived(some ? 'sections' : 'song');
	const behind = $derived(go.what === 'first' ? [] : behindOf(p, go));
	const takes = $derived(setup.values.takes[which]);
	const tune = $derived(studio.tunes.choice);

	const refusal = $derived(whyNotGo(queue, go, { tune }));
	const jobs = $derived(
		queue.jobs.filter((j) => j.projectId === p.id && (j.kind === 'song' || j.kind === 'sections'))
	);
	const job = $derived(jobs.find((j) => j.active));
	/** The last one, if it didn't work: nothing has been made since. */
	const failed = $derived(jobs.at(-1)?.status === 'failed' ? jobs.at(-1)! : null);
	toldHere(() => failed);

	const matters = $derived(isBlank(p) ? [] : mattersOf(p, studio.scoreProblems, studio.lyrics));
	const serious = $derived(matters.some((m) => m.serious));
	let mattersOpen = $state(false);

	/** Else the beats of a song are guessed, and so is where it would be cut. */
	const unsure = $derived(
		(go.what === 'changed' ? go.runs : go.what === 'again' && go.run ? [go.run] : []).some(
			(run) => (queue.fitFor(run)?.confidence ?? 1) < SURE
		)
	);
	const sings = $derived(p.sections.some(needsTune));
	const download = $derived(setup.place === 'browser' ? (setup.downloads?.total ?? 0) : 0);

	function make() {
		if (go.what === 'changed') for (const run of go.runs) queue.makeSections(run, { tune });
		else if (go.what === 'first') queue.makeSong({ tune });
		// nothing is behind that these would put right: the takes there are go on playing
		else if (go.run) queue.makeSections(go.run, { tune, use: false });
		else queue.makeSong({ tune, use: false });
	}

	// ------------------------------------------------------------------------ room for it

	/** Bytes the browser has left for the site; null: it doesn't say. */
	let left = $state<number | null>(null);
	$effect(() => {
		// again whenever something was made
		void queue.ended;
		let gone = false;
		void storageInfo().then(
			(info) => {
				if (!gone) left = roomLeft(info);
			},
			() => {}
		);
		return () => (gone = true);
	});
	const need = $derived(
		download +
			bytesFor(p, go, takes, setup.canSplit ? SPLITTERS[setup.values.splitter].stems.length : 0)
	);
	const tight = $derived(left !== null && left < need);

	// ------------------------------------------------------------------------ what to look at

	function look(m: Matter) {
		mattersOpen = false;
		if (m.field) {
			// once the list has closed and given the focus back
			const { field } = m;
			requestAnimationFrame(() =>
				document
					.querySelector<HTMLElement>(`[data-song="${field}"]`)
					?.querySelector<HTMLElement>('input, textarea')
					?.focus()
			);
			return;
		}
		const section = p.sections[m.section ?? -1];
		if (!section) return;
		view.selectSection(section.id);
		if (m.beat === null) return;
		const places = place.placesIn(section);
		const at = places.findLast((x) => x.start <= m.beat! + 1e-6);
		if (at) place.choose(section.id, at);
	}

	const amounts = $derived(
		[...new Set([1, 2, 4, takes])]
			.sort((a, b) => a - b)
			.map((n) => ({ value: n, label: String(n) }))
	);
	const TUNES = ['new', 'same', 'none'] as const satisfies readonly TuneChoice[];
</script>

<section class="box" aria-label={t('make.box')}>
	{#if behind.length && !job}<Behind all={behind} />{/if}
	{#if matters.length === 1}
		<button type="button" class={['matters', { serious }]} onclick={() => look(matters[0])}>
			<Icon name={serious ? 'error' : 'warning'} size={16} />
			<span>{matters[0].text}</span>
		</button>
	{:else if matters.length}
		<Popover label={t('make.look')} bind:open={mattersOpen} side="top" align="end">
			{#snippet trigger(props)}
				<button type="button" class={['matters', { serious }]} {...props}>
					<Icon name={serious ? 'error' : 'warning'} size={16} />
					<span>{t('make.matters', { count: matters.length })}</span>
					<Icon name="up" size={14} />
				</button>
			{/snippet}
			<ul class="list">
				{#each matters as m, i (i)}
					<li>
						<button type="button" onclick={() => look(m)}>
							<span class={['sign', { serious: m.serious }]}>
								<Icon name={m.serious ? 'error' : 'warning'} size={16} />
							</span>
							<span>{m.text}</span>
						</button>
					</li>
				{/each}
			</ul>
		</Popover>
	{/if}

	{#if job}
		{@const download = downloadOf(job)}
		<div class="doing">
			<p class="now" role="status">{jobLine(job, queue)}</p>
			<ProgressBar
				label={takeText(job) || t('make.progress')}
				value={job.status === 'running' ? shareOf(job) : null}
				text={download ? '' : partText(job)}
			/>
			<div class="after">
				<span>{(download && amountText(download)) || t('make.meanwhile')}</span>
				<button type="button" class="small" onclick={() => queue.cancel(job.id)}>
					{c('stop')}
				</button>
			</div>
		</div>
	{:else if failed}
		{@const ways = waysOf(failed)}
		<div class="failed" role="alert">
			<Icon name="error" size={17} />
			<p>{whyText(failed)}</p>
			<IconButton
				size="s"
				icon="close"
				label={t('make.putAway')}
				onclick={() => queue.dismiss(failed.id)}
			/>
		</div>
		{#if ways.includes('retry')}
			<button
				type="button"
				class="primary go"
				disabled={!studio.canEdit}
				onclick={() => queue.retry(failed.id)}
			>
				<Icon name="again" size={20} />{c('tryAgain')}
			</button>
		{/if}
		{#each ways.filter((way) => way !== 'retry') as way (way)}
			<button
				type="button"
				class="small way"
				onclick={() => takeWay(way, () => {}, failed.error?.code ?? failed.refusal)}
			>
				{wayText(way)}
			</button>
		{/each}
	{:else}
		<div class="how">
			<span class="label" aria-hidden="true">{t('make.takes')}</span>
			<Segmented
				label={t('make.takes')}
				size="s"
				options={amounts}
				value={takes}
				onchange={(n: number) => setup.set({ takes: { ...setup.values.takes, [which]: n } })}
			/>
			{#if sings}
				<Menu
					label={c('tune')}
					align="end"
					side="top"
					entries={[
						{ heading: c('tune') },
						...TUNES.map((value) => ({
							label: c(`tune.${value}`),
							note: c(`tune.${value}Note`),
							checked: tune === value,
							onselect: () => void (studio.tunes.choice = value)
						}))
					]}
				>
					{#snippet trigger(props)}
						<IconButton
							icon="note"
							label="{c('tune')}: {c(`tune.${tune}`)}"
							pressed={tune !== 'new' || undefined}
							{...props}
						/>
					{/snippet}
				</Menu>
			{/if}
		</div>
		<button
			type="button"
			class="primary go"
			disabled={refusal !== null}
			aria-describedby="make-about"
			onclick={make}
		>
			<Icon name="make" size={20} />
			{go.what === 'changed'
				? c('make.changed', { count: go.sections })
				: go.what === 'first'
					? c('make.song')
					: go.run
						? t('make.again', { name: runName(p.sections, go.run) })
						: c('make.songAgain')}
		</button>
		<div class="about" id="make-about">
			{#if refusal}
				<p class="why">{refusalText(refusal)}</p>
				{#if ['no-webgpu', 'server-down', 'server-old', 'server-no-model'].includes(refusal)}
					<button type="button" class="small" onclick={() => openSettings(groupFor(refusal))}>
						{wayText('settings')}
					</button>
				{/if}
			{:else}
				{#if download}
					<p class="load">
						<Icon name="download" size={15} />
						<span>{t('make.download', { size: formatBytes(download) })}</span>
					</p>
				{/if}
				{#if !setup.canSplit}<p>{t('make.noSplit')}</p>{/if}
				{#if unsure}<p>{c('make.unsure')}</p>{/if}
				{#if tight}
					<p class="why">
						{t('make.room', { need: formatBytes(need), free: formatBytes(left ?? 0) })}
					</p>
					<button type="button" class="small" onclick={() => openSettings('storage')}>
						{wayText('free-space')}
					</button>
				{/if}
				{#if go.what === 'again' && !unsure && !behind.length}<p>{t('make.kept')}</p>
				{:else if go.what === 'first' && !download}<p>{t('make.next')}</p>{/if}
				{#if some}
					<button type="button" class="small" onclick={() => queue.makeSong({ tune })}>
						{c('make.songAgain')}
					</button>
				{/if}
			{/if}
		</div>
	{/if}
</section>

<style>
	.box {
		display: grid;
		gap: 10px;
		padding: 12px 16px 14px;
		border-top: 1px solid var(--line-2);
		background: var(--panel-2);
	}
	.how {
		display: flex;
		align-items: center;
		gap: 10px;
	}
	.how .label {
		flex: 1;
		margin: 0;
	}
	.go {
		display: flex;
		align-items: center;
		justify-content: center;
		gap: 10px;
		min-height: 48px;
		padding: 8px 16px;
		border-radius: 11px;
		font-family: var(--display);
		font-size: 0.96rem;
		font-weight: 650;
		line-height: 1.2;
		letter-spacing: -0.02em;
	}
	.about {
		display: grid;
		justify-items: start;
		gap: 7px;
		font-size: 0.78rem;
		line-height: 1.45;
		color: var(--muted);
	}
	.load {
		display: flex;
		gap: 7px;
	}
	.load :global(svg) {
		flex: none;
		margin-top: 1px;
	}
	.why {
		color: var(--text);
	}
	.matters {
		display: flex;
		align-items: center;
		gap: 8px;
		width: 100%;
		padding: 7px 10px;
		background: none;
		box-shadow: none;
		font-size: 0.8rem;
		font-weight: 500;
		text-align: left;
	}
	.matters span {
		flex: 1;
	}
	.matters > :global(svg:first-child),
	.sign {
		flex: none;
		color: var(--warn);
	}
	.matters.serious > :global(svg:first-child),
	.sign.serious {
		color: var(--err);
	}
	.sign {
		margin-top: 1px;
	}
	.failed {
		display: flex;
		align-items: start;
		gap: 9px;
		font-size: 0.84rem;
		line-height: 1.45;
	}
	.failed p {
		flex: 1;
	}
	.failed > :global(svg) {
		flex: none;
		margin-top: 2px;
		color: var(--err);
	}
	.way {
		justify-self: start;
	}
	.list {
		display: grid;
		gap: 2px;
		width: 320px;
		margin: -8px;
		padding: 0;
		list-style: none;
	}
	.list button {
		display: flex;
		gap: 9px;
		width: 100%;
		padding: 8px;
		border-color: transparent;
		background: none;
		box-shadow: none;
		font-size: 0.82rem;
		font-weight: 450;
		line-height: 1.45;
		text-align: left;
	}
	.list button:hover:not(:disabled) {
		border-color: transparent;
		background: var(--panel-3);
	}
	.doing {
		display: grid;
		gap: 9px;
	}
	.now {
		font-family: var(--display);
		font-size: 0.92rem;
		font-weight: 600;
		letter-spacing: -0.01em;
	}
	.after {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
		font-size: 0.78rem;
		line-height: 1.4;
		color: var(--muted);
	}
</style>
