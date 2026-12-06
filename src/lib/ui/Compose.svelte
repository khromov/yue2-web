<script lang="ts">
	import { tick } from 'svelte';
	import { app } from './app.svelte';
	import { EXAMPLES, SECTION_TAGS, STYLE_WORDS } from './examples';
	import { formatDuration } from './format';
	import StyleInput from './StyleInput.svelte';
	import {
		BROWSE_ORDER,
		categoryLabel,
		VOCABULARY_PAGE,
		formatCount,
		topByCategory
	} from './vocabulary';

	const LYRICS_PLACEHOLDER =
		'[Verse]\nOne sung phrase per line\n\n[Chorus]\n…\n\nLeave empty for an instrumental.';
	const MIN_LEN = 10;
	const MAX_LEN = 480;
	let lyricsEl: HTMLTextAreaElement | undefined = $state();
	/** Caret position in the lyrics when the field last lost focus (null: never focused). */
	let lyricsCaret: number | null = null;
	let showWords = $state(false);
	let wordGroup = $state('language');

	/** Browse tabs: the training vocabulary by category once loaded, a curated list before. */
	const groups = $derived(
		app.vocab
			? BROWSE_ORDER.filter((c) => app.vocab!.categories.includes(c)).map((c) => ({
					id: c,
					label: categoryLabel(c),
					words: topByCategory(app.vocab!, c, c === 'language' ? 40 : 48).map(
						(t): { tag: string; tracks: number | null } => ({ tag: t.tag, tracks: t.tracks })
					)
				}))
			: STYLE_WORDS.map((g) => ({
					id: g.group.toLowerCase(),
					label: g.group,
					words: g.words.map((w) => ({ tag: w, tracks: null as number | null }))
				}))
	);
	const words = $derived(groups.find((g) => g.id === wordGroup)?.words ?? groups[0]?.words ?? []);
	const styleParts = $derived(
		app.request.style
			.split(',')
			.map((s) => s.trim().toLowerCase())
			.filter(Boolean)
	);

	function addWord(w: string) {
		const s = app.request.style.trim().replace(/,\s*$/, '');
		if (styleParts.includes(w.toLowerCase())) return;
		app.request.style = s ? `${s}, ${w}` : w;
	}

	function insertTag(tag: string) {
		const el = lyricsEl;
		const text = app.request.lyrics;
		// Where the caret was when the lyrics were last edited; before that, at the end
		const at = Math.min(lyricsCaret ?? text.length, text.length);
		const before = text.slice(0, at);
		const prefix =
			before && !before.endsWith('\n') ? '\n\n' : before.endsWith('\n\n') || !before ? '' : '\n';
		const insert = `${prefix}${tag}\n`;
		app.request.lyrics = before + insert + text.slice(at);
		const pos = before.length + insert.length;
		lyricsCaret = pos;
		void tick().then(() => {
			el?.focus();
			el?.setSelectionRange(pos, pos);
		});
	}

	function loadExample(id: string) {
		const ex = EXAMPLES.find((e) => e.id === id);
		if (!ex) return;
		app.request.style = ex.style;
		app.request.lyrics = ex.lyrics;
		lyricsCaret = null;
		app.request.duration = ex.duration;
		app.request.abc = '';
		app.planned = null;
	}

	const lines = $derived(
		app.request.lyrics.split('\n').filter((l) => l.trim() && !/^\[.*\]$/.test(l.trim())).length
	);
	const sections = $derived(
		app.request.lyrics.split('\n').filter((l) => /^\[.*\]$/.test(l.trim())).length
	);
	const fill = $derived(`${(100 * (app.request.duration - MIN_LEN)) / (MAX_LEN - MIN_LEN)}%`);
</script>

<section class="panel compose" aria-label="Song">
	<div class="mod-head">
		<span class="idx">01</span>
		<h2>Your song</h2>
		<select
			class="examples"
			aria-label="Load an example"
			value=""
			onchange={(e) => {
				loadExample(e.currentTarget.value);
				e.currentTarget.value = '';
			}}
		>
			<option value="" disabled>Examples…</option>
			{#each EXAMPLES as ex (ex.id)}
				<option value={ex.id}>{ex.label}</option>
			{/each}
		</select>
	</div>

	<div class="field">
		<div class="field-head">
			<label for="style">Style</label>
			<button
				type="button"
				class="ghost small browse"
				class:open={showWords}
				onclick={() => (showWords = !showWords)}
				aria-expanded={showWords}
			>
				<svg class="btn-icon" viewBox="0 0 16 16" aria-hidden="true">
					<path
						d="M2.5 3.5h4v4h-4zM9.5 3.5h4v4h-4zM2.5 10.5h4v4h-4zM9.5 10.5h4v4h-4z"
						fill="none"
						stroke="currentColor"
						stroke-width="1.4"
					/>
				</svg>
				{showWords ? 'Hide' : 'Browse'} tags
			</button>
		</div>
		<StyleInput vocab={app.vocab} />
		<p class="hint">
			Start with the language (or <em>Instrumental</em>), then genre, voice, instruments, mood, key
			and BPM. Any words work; separate tags with commas.
			{#if app.vocab}
				Suggestions and counts come from the
				<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- external page -->
				<a href={VOCABULARY_PAGE} target="_blank" rel="noreferrer">
					{formatCount(app.vocab.tracks)} training tracks
				</a>
				of YuE2-RS-FTW-4.6B: a word the model met often is a word it understands.
			{/if}
		</p>
		{#if showWords}
			<div class="words">
				<div class="tabs" role="tablist" aria-label="Style word groups">
					{#each groups as g (g.id)}
						<button
							type="button"
							role="tab"
							aria-selected={wordGroup === g.id}
							class:on={wordGroup === g.id}
							onclick={() => (wordGroup = g.id)}
						>
							{g.label}
						</button>
					{/each}
				</div>
				<div class="row chips">
					{#each words as w (w.tag)}
						<button
							type="button"
							class="chip"
							disabled={styleParts.includes(w.tag.toLowerCase())}
							onclick={() => addWord(w.tag)}
							title={w.tracks ? `${formatCount(w.tracks)} training tracks` : undefined}
						>
							<span class="plus" aria-hidden="true">+</span>{w.tag}{#if w.tracks}<span class="n">
									{formatCount(w.tracks)}
								</span>{/if}
						</button>
					{/each}
				</div>
			</div>
		{/if}
	</div>

	<div class="field">
		<div class="field-head">
			<label for="lyrics">Lyrics</label>
			<span class="counter mono">
				{sections} section{sections === 1 ? '' : 's'} · {lines} sung line{lines === 1 ? '' : 's'}
			</span>
		</div>
		<div class="pads" role="group" aria-label="Insert a section tag">
			{#each SECTION_TAGS as tag (tag)}
				<button type="button" class="pad" onclick={() => insertTag(tag)}>{tag}</button>
			{/each}
		</div>
		<textarea
			id="lyrics"
			bind:this={lyricsEl}
			onblur={(e) => (lyricsCaret = e.currentTarget.selectionStart)}
			bind:value={app.request.lyrics}
			rows="12"
			spellcheck="false"
			placeholder={LYRICS_PLACEHOLDER}></textarea>
		<p class="hint">
			Section tags stay in English in every language. One line is one sung phrase; a stress mark
			helps a word that is often misread.
		</p>
	</div>

	<div class="field length">
		<div class="field-head">
			<label for="duration">Length, at most</label>
			<output class="lcd readout" for="duration">{formatDuration(app.request.duration)}</output>
		</div>
		<input
			id="duration"
			type="range"
			min={MIN_LEN}
			max={MAX_LEN}
			step="5"
			style:--fill={fill}
			bind:value={app.request.duration}
		/>
		<div class="ticks mono" aria-hidden="true">
			<span>{formatDuration(MIN_LEN)}</span><span>{formatDuration(MAX_LEN)}</span>
		</div>
		<p class="hint">
			The model ends the song where the song ends; this only caps it. Every extra second costs
			generation time.
		</p>
	</div>
</section>

<style>
	.compose {
		display: grid;
		gap: 24px;
	}
	.examples {
		width: auto;
		max-width: 52%;
		padding: 7px 34px 7px 12px;
		font-size: 0.82rem;
		border-radius: 999px;
	}
	.field-head {
		display: flex;
		justify-content: space-between;
		align-items: center;
		gap: 10px;
		margin-bottom: 8px;
		min-height: 28px;
	}
	.field-head label {
		margin: 0;
		font-family: var(--mono);
		font-size: 0.72rem;
		font-weight: 500;
		text-transform: uppercase;
		letter-spacing: 0.14em;
	}
	.browse {
		display: inline-flex;
		align-items: center;
		gap: 6px;
	}
	.browse.open {
		color: var(--signal);
	}
	.words {
		margin-top: 12px;
		padding: 12px;
		border: 1px solid var(--line);
		border-radius: var(--radius-m);
		background: var(--bg-2);
	}
	.words .tabs {
		margin-bottom: 10px;
		padding-bottom: 10px;
		border-bottom: 1px solid var(--line);
	}
	.chips {
		gap: 6px;
		max-height: 220px;
		overflow: auto;
	}
	.plus {
		color: var(--signal);
		font-weight: 700;
	}
	.n {
		font-size: 0.68rem;
		color: var(--faint);
		margin-left: 2px;
		font-family: var(--mono);
	}
	.counter {
		font-size: 0.72rem;
		color: var(--faint);
	}
	/* section tags are drum-machine pads */
	.pads {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
		margin-bottom: 10px;
	}
	.pad {
		padding: 6px 10px;
		border-radius: 8px;
		font-family: var(--mono);
		font-size: 0.74rem;
		font-weight: 500;
		color: var(--muted);
		background: linear-gradient(180deg, #202026, #18181d);
		border: 1px solid var(--line-2);
		box-shadow:
			inset 0 1px 0 rgba(255, 255, 255, 0.06),
			0 2px 0 #050506;
	}
	.pad:hover:not(:disabled) {
		color: var(--signal);
		border-color: var(--signal-line);
	}
	.pad:active:not(:disabled) {
		transform: translateY(2px);
		box-shadow:
			inset 0 1px 0 rgba(255, 255, 255, 0.04),
			0 0 0 #050506;
	}
	textarea {
		font-family: var(--mono);
		font-size: 0.88rem;
		padding: 14px 16px;
		min-height: 240px;
	}
	.readout {
		font-size: 1.9rem;
		line-height: 1;
		color: var(--signal);
		text-shadow: 0 0 16px rgba(214, 255, 60, 0.35);
	}
	.ticks {
		display: flex;
		justify-content: space-between;
		font-size: 0.64rem;
		color: var(--faint);
		padding: 0 2px;
		margin-top: 2px;
	}
	@media (max-width: 520px) {
		.examples {
			max-width: 100%;
			width: 100%;
		}
		textarea {
			min-height: 200px;
		}
	}
</style>
