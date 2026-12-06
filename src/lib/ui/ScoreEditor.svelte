<script lang="ts">
	import type { TuneObjectArray } from 'abcjs';
	import type { Cot } from '../yue2/prompt';
	import { chordsOf, headerField, replaceChord } from './abc-tools';
	import { app } from './app.svelte';

	const ABC_PLACEHOLDER = 'X:1\nM:4/4\nL:1/8\nQ:1/4=84\nK:Dmin\n"Dm" A2 AG F2 E2 | "C" G4- G2 z2 |';
	let paper: HTMLDivElement | undefined = $state();
	let visual: TuneObjectArray | null = null;
	let renderError = $state('');
	let view = $state<'sheet' | 'text'>('sheet');
	let abcjs: typeof import('abcjs') | null = $state(null);
	let editing = $state<string | null>(null);
	let editValue = $state('');

	const planning = $derived(app.busy && app.run?.kind === 'plan');
	const text = $derived(planning ? (app.run?.scoreText ?? '') : app.request.abc);
	const chords = $derived(chordsOf(text));
	const key = $derived(headerField(text, 'K'));
	const meter = $derived(headerField(text, 'M'));
	const tempo = $derived(headerField(text, 'Q'));
	const edited = $derived(
		!!app.planned && !!app.request.abc && app.request.abc !== app.planned.text
	);

	const modes: { id: Cot; label: string; note: string }[] = [
		{ id: 'full', label: 'Full score', note: 'melody and chords' },
		{ id: 'melody', label: 'Melody', note: 'free accompaniment' },
		{ id: 'off', label: 'Off', note: 'no score' }
	];

	$effect(() => {
		void import('abcjs').then((m) => (abcjs = m.default ?? m));
	});

	$effect(() => {
		const abc = text;
		const lib = abcjs;
		if (!lib || !paper || view !== 'sheet') return;
		const handle = setTimeout(
			() => {
				try {
					visual = lib.renderAbc(paper!, abc || 'X:1\nT:\nK:C\n', {
						responsive: 'resize',
						foregroundColor: '#ecebf2',
						paddingleft: 0,
						paddingright: 0,
						paddingtop: 4,
						paddingbottom: 4,
						add_classes: true
					});
					renderError = '';
				} catch (e) {
					renderError = (e as Error).message;
				}
			},
			planning ? 400 : 150
		);
		return () => clearTimeout(handle);
	});

	function transpose(steps: number) {
		if (!abcjs || !app.request.abc) return;
		let vis = visual;
		if (!vis) {
			const div = document.createElement('div');
			vis = abcjs.renderAbc(div, app.request.abc);
		}
		app.request.abc = abcjs.strTranspose(app.request.abc, vis, steps);
	}

	function startEdit(chord: string) {
		editing = chord;
		editValue = chord;
	}

	function commitEdit() {
		if (editing && editValue.trim() && editValue.trim() !== editing) {
			app.request.abc = replaceChord(
				app.request.abc,
				editing,
				editValue.trim().replaceAll('"', '')
			);
		}
		editing = null;
	}

	function clearScore() {
		app.request.abc = '';
		app.planned = null;
	}

	function restorePlanned() {
		if (app.planned) app.request.abc = app.planned.text;
	}
</script>

<section class="panel score" aria-label="Score">
	<div class="row head">
		<h2>Score &amp; chords</h2>
		<div class="segmented" role="radiogroup" aria-label="Score mode">
			{#each modes as m (m.id)}
				<button
					type="button"
					role="radio"
					aria-checked={app.request.cot === m.id}
					class:on={app.request.cot === m.id}
					title={m.note}
					disabled={app.busy}
					onclick={() => (app.request.cot = m.id)}
				>
					{m.label}
				</button>
			{/each}
		</div>
	</div>

	{#if app.request.cot === 'off'}
		<p class="muted">
			No score: the music tokens follow the style and the lyrics directly. Switch to <em>
				Full score
			</em> to plan melody and chords first.
		</p>
	{:else}
		<p class="muted intro">
			The model first writes an ABC score of the song: key, meter, tempo, sections, a vocal line{app
				.request.cot === 'full'
				? ' and chords'
				: ''}; the music then follows it. Write it now to edit chords and notes before the song is
			made, paste your own, or leave it empty and the model writes it during generation.
		</p>
		<div class="row actions">
			<button type="button" onclick={() => app.planScore()} disabled={app.busy}>
				{app.request.abc ? 'Write a new score' : 'Write the score'}
			</button>
			{#if planning}
				<button type="button" class="ghost" onclick={() => app.cancel()}>Stop</button>
			{/if}
			{#if app.request.abc && !app.busy}
				<button
					type="button"
					class="ghost"
					onclick={() => transpose(-1)}
					title="Transpose down a semitone"
				>
					♭ −1
				</button>
				<button
					type="button"
					class="ghost"
					onclick={() => transpose(1)}
					title="Transpose up a semitone"
				>
					♯ +1
				</button>
				{#if edited}
					<button type="button" class="ghost" onclick={restorePlanned}>Undo edits</button>
				{/if}
				<button type="button" class="ghost danger" onclick={clearScore}>Clear</button>
			{/if}
		</div>

		{#if text}
			<div class="facts row">
				{#if key}<span class="chip">Key {key}</span>{/if}
				{#if meter}<span class="chip">Meter {meter}</span>{/if}
				{#if tempo}<span class="chip">Tempo {tempo}</span>{/if}
				{#if edited}<span class="chip edited">edited</span>{/if}
			</div>
		{/if}

		{#if chords.length && app.request.cot === 'full'}
			<div class="chords">
				<h3>Chords <span class="faint">· click one to change every use</span></h3>
				<div class="row chord-list">
					{#each chords as c (c.chord)}
						{#if editing === c.chord}
							<input
								class="chord-input mono"
								type="text"
								bind:value={editValue}
								onblur={commitEdit}
								onkeydown={(e) => {
									if (e.key === 'Enter') commitEdit();
									if (e.key === 'Escape') editing = null;
								}}
								aria-label={`Replace chord ${c.chord}`}
							/>
						{:else}
							<button
								type="button"
								class="chord mono"
								disabled={planning || app.busy}
								onclick={() => startEdit(c.chord)}
								title={`${c.count} use${c.count > 1 ? 's' : ''}`}
							>
								{c.chord}<span class="count">×{c.count}</span>
							</button>
						{/if}
					{/each}
				</div>
			</div>
		{/if}

		<div class="tabs row">
			<button
				type="button"
				class="ghost small"
				class:on={view === 'sheet'}
				onclick={() => (view = 'sheet')}
			>
				Sheet
			</button>
			<button
				type="button"
				class="ghost small"
				class:on={view === 'text'}
				onclick={() => (view = 'text')}
			>
				ABC text
			</button>
		</div>
		{#if view === 'sheet'}
			<div class="sheet" class:empty={!text}>
				{#if !text}
					<p class="faint">No score yet.</p>
				{/if}
				<div bind:this={paper} class="paper" class:hidden={!text}></div>
				{#if renderError}<p class="faint">Notation preview failed: {renderError}</p>{/if}
			</div>
		{:else}
			<textarea
				class="abc mono"
				rows="14"
				spellcheck="false"
				readonly={planning}
				value={text}
				oninput={(e) => (app.request.abc = e.currentTarget.value)}
				placeholder={ABC_PLACEHOLDER}></textarea>
		{/if}
	{/if}
</section>

<style>
	.score {
		display: grid;
		gap: 12px;
	}
	.head {
		justify-content: space-between;
	}
	.intro {
		margin: 0;
		font-size: 0.86rem;
	}
	.segmented {
		display: flex;
		background: var(--bg-2);
		border: 1px solid var(--line-2);
		border-radius: var(--radius-s);
		padding: 3px;
		gap: 3px;
	}
	.segmented button {
		border: none;
		background: transparent;
		padding: 5px 10px;
		font-size: 0.82rem;
		color: var(--muted);
	}
	.segmented button.on {
		background: var(--panel-2);
		color: var(--text);
		box-shadow: inset 0 0 0 1px var(--line-2);
	}
	.facts {
		gap: 6px;
	}
	.edited {
		color: var(--warn);
		border-color: var(--warn);
	}
	.chords h3 {
		margin-bottom: 8px;
		text-transform: none;
		letter-spacing: 0;
		font-size: 0.82rem;
	}
	.chord-list {
		gap: 6px;
	}
	.chord {
		padding: 5px 10px;
		font-size: 0.9rem;
		background: var(--bg-2);
	}
	.count {
		font-size: 0.7rem;
		color: var(--faint);
		margin-left: 5px;
	}
	.chord-input {
		width: 96px;
		padding: 5px 8px;
	}
	.tabs {
		gap: 2px;
		border-bottom: 1px solid var(--line);
		padding-bottom: 6px;
	}
	.tabs .on {
		color: var(--text);
		background: var(--panel-2);
	}
	.sheet {
		background: var(--bg-2);
		border: 1px solid var(--line);
		border-radius: var(--radius-s);
		padding: 10px 12px;
		max-height: 460px;
		overflow: auto;
	}
	.sheet.empty {
		padding: 18px;
		text-align: center;
	}
	.paper.hidden {
		display: none;
	}
	.paper :global(svg) {
		max-width: 100%;
	}
	.abc {
		font-size: 0.85rem;
		white-space: pre;
	}
</style>
