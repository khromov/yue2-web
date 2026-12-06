<script lang="ts">
	import type { Cot } from '../yue2/prompt';
	import { chordsOf, headerField, replaceChord } from './abc-tools';
	import { app } from './app.svelte';

	const ABC_PLACEHOLDER = 'X:1\nM:4/4\nL:1/8\nQ:1/4=84\nK:Dmin\n"Dm" A2 AG F2 E2 | "C" G4- G2 z2 |';
	let paper: HTMLDivElement | undefined = $state();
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
					lib.renderAbc(paper!, abc || 'X:1\nT:\nK:C\n', {
						responsive: 'resize',
						// ink on the paper sheet
						foregroundColor: '#1b1a17',
						paddingleft: 0,
						paddingright: 0,
						paddingtop: 8,
						paddingbottom: 8,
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
		// strTranspose splices at the character offsets of the parse it is given: always parse
		// the exact text being transposed (the sheet's cached parse may be stale or debounced)
		const text = app.request.abc;
		const vis = abcjs.renderAbc(document.createElement('div'), text);
		app.request.abc = abcjs.strTranspose(text, vis, steps);
	}

	function startEdit(chord: string) {
		editing = chord;
		editValue = chord;
	}

	function commitEdit() {
		const next = editValue.trim().replaceAll('"', '');
		// An empty name would leave an empty chord symbol ""
		if (editing && next && next !== editing) {
			app.request.abc = replaceChord(app.request.abc, editing, next);
		}
		editing = null;
	}

	function focusOnMount(el: HTMLInputElement) {
		el.focus();
		el.select();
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
	<div class="mod-head">
		<span class="idx">02</span>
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
		<p class="muted intro">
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
			<button type="button" class="write" onclick={() => app.planScore()} disabled={app.busy}>
				<svg class="btn-icon" viewBox="0 0 16 16" aria-hidden="true">
					<path
						d="M10.8 2.7a1.6 1.6 0 0 1 2.3 2.3L5.6 12.5l-3.1.8.8-3.1 7.5-7.5Z"
						fill="none"
						stroke="currentColor"
						stroke-width="1.5"
						stroke-linejoin="round"
					/>
				</svg>
				{app.request.abc ? 'Write a new score' : 'Write the score'}
			</button>
			{#if planning}
				<button type="button" class="ghost" onclick={() => app.cancel()}>Stop</button>
			{/if}
			{#if app.request.abc && !app.busy}
				<span class="transpose" role="group" aria-label="Transpose">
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
				</span>
				{#if edited}
					<button type="button" class="ghost" onclick={restorePlanned}>Undo edits</button>
				{/if}
				<button type="button" class="ghost danger" onclick={clearScore}>Clear</button>
			{/if}
		</div>

		{#if text}
			<div class="facts">
				{#if key}<span class="chip fact"><span class="k">Key</span> {key}</span>{/if}
				{#if meter}<span class="chip fact"><span class="k">Meter</span> {meter}</span>{/if}
				{#if tempo}<span class="chip fact"><span class="k">Tempo</span> {tempo}</span>{/if}
				{#if edited}<span class="chip edited">edited</span>{/if}
			</div>
		{/if}

		{#if chords.length && app.request.cot === 'full'}
			<div class="chords">
				<h3>Chords <span class="faint">· click one to change every use</span></h3>
				<div class="chord-list">
					{#each chords as c (c.chord)}
						{#if editing === c.chord}
							<input
								class="chord-input mono"
								type="text"
								bind:value={editValue}
								use:focusOnMount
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

		<div class="view">
			<div class="tabs">
				<button type="button" class:on={view === 'sheet'} onclick={() => (view = 'sheet')}>
					Sheet
				</button>
				<button type="button" class:on={view === 'text'} onclick={() => (view = 'text')}>
					ABC text
				</button>
			</div>
			{#if planning}<span class="writing mono">
					<span class="led on pulse"></span>writing…
				</span>{/if}
		</div>
		{#if view === 'sheet'}
			<div class="sheet" class:empty={!text} class:planning>
				{#if !text}
					<p class="blank">No score yet.</p>
				{/if}
				<div bind:this={paper} class="paper" class:hidden={!text}></div>
				{#if renderError}<p class="render-error">Notation preview failed: {renderError}</p>{/if}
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
		gap: 16px;
	}
	.intro {
		font-size: 0.86rem;
		line-height: 1.6;
	}
	.actions {
		gap: 6px;
	}
	.write {
		display: inline-flex;
		align-items: center;
		gap: 8px;
	}
	.transpose {
		display: inline-flex;
		gap: 2px;
		padding: 2px;
		border-radius: 11px;
		border: 1px solid var(--line);
	}
	.transpose button {
		font-family: var(--mono);
		font-size: 0.82rem;
	}
	.facts {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
	}
	.fact {
		font-family: var(--mono);
		color: var(--text);
		font-size: 0.78rem;
	}
	.k {
		color: var(--faint);
		text-transform: uppercase;
		font-size: 0.64rem;
		letter-spacing: 0.12em;
	}
	.edited {
		color: var(--warn);
		border-color: rgba(255, 203, 92, 0.5);
	}
	.chords h3 {
		margin-bottom: 10px;
	}
	.chords h3 .faint {
		text-transform: none;
		letter-spacing: 0;
		font-family: var(--sans);
		font-size: 0.78rem;
	}
	.chord-list {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
	}
	/* chords are keys you can press */
	.chord {
		min-width: 64px;
		padding: 9px 14px 10px;
		border-radius: 12px;
		font-size: 1.05rem;
		font-weight: 600;
		text-align: left;
		background: linear-gradient(180deg, #24242b, #1a1a20);
		box-shadow:
			inset 0 1px 0 rgba(255, 255, 255, 0.07),
			0 3px 0 #050506;
	}
	.chord:hover:not(:disabled) {
		border-color: var(--signal-line);
		color: var(--signal);
	}
	.chord:active:not(:disabled) {
		transform: translateY(2px);
		box-shadow:
			inset 0 1px 0 rgba(255, 255, 255, 0.05),
			0 1px 0 #050506;
	}
	.count {
		font-size: 0.68rem;
		font-weight: 500;
		color: var(--faint);
		margin-left: 6px;
	}
	.chord-input {
		width: 104px;
		padding: 9px 12px;
		font-size: 1.05rem;
		border-color: var(--signal);
	}
	.view {
		display: flex;
		justify-content: space-between;
		align-items: center;
		gap: 10px;
		padding-top: 4px;
	}
	.writing {
		display: inline-flex;
		align-items: center;
		gap: 8px;
		font-size: 0.72rem;
		color: var(--signal);
		text-transform: uppercase;
		letter-spacing: 0.12em;
	}
	/* the score is printed on paper, lying on the dark desk */
	.sheet {
		position: relative;
		background: linear-gradient(180deg, rgba(255, 255, 255, 0.5), transparent 40%), var(--paper);
		color: var(--ink);
		border-radius: 6px 6px 14px 14px;
		padding: 18px 20px;
		max-height: 480px;
		overflow: auto;
		box-shadow:
			0 1px 0 rgba(255, 255, 255, 0.6) inset,
			0 24px 50px -24px rgba(0, 0, 0, 0.95),
			0 0 0 1px rgba(0, 0, 0, 0.4);
	}
	.sheet.planning {
		box-shadow:
			0 1px 0 rgba(255, 255, 255, 0.6) inset,
			0 0 0 2px rgba(214, 255, 60, 0.6),
			0 24px 50px -24px rgba(0, 0, 0, 0.95);
	}
	.sheet.empty {
		padding: 30px 18px;
		text-align: center;
		background:
			repeating-linear-gradient(
					180deg,
					transparent 0 13px,
					rgba(27, 26, 23, 0.14) 13px 14px,
					transparent 14px 22px
				)
				center / 100% 64px no-repeat,
			var(--paper);
	}
	.blank {
		position: relative;
		display: inline-block;
		padding: 2px 10px;
		background: var(--paper);
		font-family: var(--mono);
		font-size: 0.8rem;
		color: #57534a;
	}
	.render-error {
		font-size: 0.8rem;
		color: #8a2f2f;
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
		min-height: 260px;
	}
	@media (max-width: 520px) {
		.mod-head .segmented {
			width: 100%;
		}
		.sheet {
			padding: 12px;
		}
	}
</style>
