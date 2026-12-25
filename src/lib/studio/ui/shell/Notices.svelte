<!--
	What concerns the whole song or the whole studio: a recording that could not be stored, that the song
	can't be saved, that another tab has it, that closing the page stopped a job, that this browser can't
	make music. One at a time, the worst first; and on a first visit the one hint there is.
-->
<script lang="ts">
	import { untrack } from 'svelte';
	import { shellTexts } from '../../i18n/shell';
	import { store, stored } from '../../state/page';
	import { studio } from '../../state/studio.svelte';
	import { errorText, readOnlyText, wayText } from '../../state/texts';
	import { jobTitle } from '../shared/jobs';
	import { saveCopy, takeWay } from './frame.svelte';
	import Notice from './Notice.svelte';
	import Unstored from './Unstored.svelte';

	const { t } = shellTexts;
	const { library, queue, setup } = studio;

	const HINT_KEY = 'yue2.studio.hint';

	/** Put away for this visit: what it was about, so that the same of another song shows again. */
	let closed = $state<string[]>([]);
	let hinted = $state(stored(HINT_KEY) !== null);

	const project = $derived(studio.project);
	const missing = $derived(studio.found.missing.length);
	const untouched = $derived(!project.songs.length && !project.tracks.length);

	const stopped = $derived(studio.stopped);

	type Which =
		'read-only' | 'save' | 'stopped' | 'missing' | 'problems' | 'no-gpu' | 'no-split' | 'hint';
	const which = $derived.by((): Which | null => {
		const open = (w: Which, about = '') => !closed.includes(`${w} ${about}`);
		if (studio.readOnly) return 'read-only';
		if (studio.saveProblem) return 'save';
		if (stopped.length) return 'stopped';
		if (missing && open('missing', project.id)) return 'missing';
		if (studio.found.problems.length && open('problems', project.id)) return 'problems';
		if (setup.refusal === 'no-webgpu' && open('no-gpu')) return 'no-gpu';
		if (!setup.canSplit && setup.place === 'server' && open('no-split')) return 'no-split';
		if (!hinted && untouched && !queue.busy && project.sections.length > 1)
			return library.list?.length === 1 ? 'hint' : null;
		return null;
	});

	/** With nothing in its way now: a server may be away, a section gone. */
	const againGoes = $derived(stopped.some((j) => queue.whyNot(j.order) === null));
	// who makes something here again has seen what is missing
	$effect(() => {
		if (stopped.length && queue.jobs.some((j) => j.active && j.projectId === project.id))
			untrack(() => studio.dealWithStopped(false));
	});

	const close = (w: Which, about = '') => (closed = [...closed, `${w} ${about}`]);

	function noMoreHint() {
		hinted = true;
		store(HINT_KEY, '1');
	}
	// who has made something has found the way
	$effect(() => {
		if (!hinted && queue.busy) noMoreHint();
	});
</script>

{#if studio.intake.unstored}
	<Unstored problem={studio.intake.unstored.problem} />
{:else if which === 'read-only'}
	{@const why = studio.readOnly!}
	<Notice tone="warning" icon="lock" text={readOnlyText(why)}>
		{#snippet actions()}
			{#if why === 'busy' || why === 'lost'}
				{#if studio.saveProblem}
					<button type="button" onclick={saveCopy}>{wayText('copy')}</button>
				{/if}
				<button type="button" onclick={() => library.takeOver()}>{t('notice.takeOver')}</button>
			{:else if why === 'newer'}
				<button type="button" onclick={() => location.reload()}>{t('notice.reload')}</button>
			{:else if why === 'gone'}
				<button type="button" onclick={saveCopy}>{wayText('copy')}</button>
			{/if}
		{/snippet}
	</Notice>
{:else if which === 'save'}
	{@const problem = studio.saveProblem!}
	<Notice tone="error" icon="error" text={errorText(problem)}>
		{#snippet actions()}
			{#each problem.ways as way (way)}
				<button type="button" onclick={() => takeWay(way, () => studio.save(), problem.code)}>
					{wayText(way)}
				</button>
			{/each}
		{/snippet}
	</Notice>
{:else if which === 'stopped'}
	{@const [first, ...others] = stopped}
	<Notice
		tone="warning"
		icon="warning"
		text={others.length
			? t('notice.stoppedMany', { count: stopped.length })
			: t('notice.stopped', { what: jobTitle(first, project) })}
		onclose={() => studio.dealWithStopped(false)}
	>
		{#snippet actions()}
			{#if againGoes}
				<button type="button" onclick={() => studio.dealWithStopped(true)}>
					{t(others.length ? 'notice.makeAllAgain' : 'notice.makeAgain')}
				</button>
			{/if}
		{/snippet}
	</Notice>
{:else if which === 'missing'}
	<Notice
		tone="warning"
		icon="warning"
		text={t(studio.found.fromFile ? 'notice.missingFile' : 'notice.missing', { count: missing })}
		onclose={() => close('missing', project.id)}
	/>
{:else if which === 'problems'}
	<Notice
		tone="warning"
		icon="warning"
		text={t('notice.problems')}
		onclose={() => close('problems', project.id)}
	/>
{:else if which === 'no-gpu'}
	<Notice tone="warning" icon="warning" text={t('notice.noGpu')} onclose={() => close('no-gpu')} />
{:else if which === 'no-split'}
	<Notice icon="info" text={t('notice.noSplit')} onclose={() => close('no-split')} />
{:else if which === 'hint'}
	<Notice icon="info" text={t('notice.hint')}>
		{#snippet actions()}
			<button type="button" onclick={noMoreHint}>{t('notice.hintClose')}</button>
		{/snippet}
	</Notice>
{/if}
