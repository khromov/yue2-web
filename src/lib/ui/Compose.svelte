<script lang="ts">
	import { app } from './app.svelte';
	import { EXAMPLES, SECTION_TAGS, STYLE_WORDS } from './examples';
	import { formatDuration } from './format';
	import StyleInput from './StyleInput.svelte';
	import {
		BROWSE_ORDER,
		CATEGORY_LABELS,
		VOCABULARY_PAGE,
		formatCount,
		topByCategory
	} from './vocabulary';

	const LYRICS_PLACEHOLDER =
		'[Verse]\nOne sung phrase per line\n\n[Chorus]\n…\n\nLeave empty for an instrumental.';
	let lyricsEl: HTMLTextAreaElement | undefined = $state();
	let showWords = $state(false);
	let wordGroup = $state('language');

	/** Browse tabs: the training vocabulary by category once loaded, a curated list before. */
	const groups = $derived(
		app.vocab
			? BROWSE_ORDER.filter((c) => app.vocab!.categories.includes(c)).map((c) => ({
					id: c,
					label: CATEGORY_LABELS[c] ?? c,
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
		const at = el ? el.selectionStart : text.length;
		const before = text.slice(0, at);
		const prefix =
			before && !before.endsWith('\n') ? '\n\n' : before.endsWith('\n\n') || !before ? '' : '\n';
		const insert = `${prefix}${tag}\n`;
		app.request.lyrics = before + insert + text.slice(at);
		requestAnimationFrame(() => {
			el?.focus();
			const pos = before.length + insert.length;
			el?.setSelectionRange(pos, pos);
		});
	}

	function loadExample(id: string) {
		const ex = EXAMPLES.find((e) => e.id === id);
		if (!ex) return;
		app.request.style = ex.style;
		app.request.lyrics = ex.lyrics;
		app.request.duration = ex.duration;
		app.request.abc = '';
		app.planned = null;
	}

	const lines = $derived(
		app.request.lyrics.split('\n').filter((l) => l.trim() && !/^\[.*\]$/.test(l.trim())).length
	);
</script>

<section class="panel compose" aria-label="Song">
	<div class="head row">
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

	<div>
		<div class="row between">
			<label for="style">Style</label>
			<button
				type="button"
				class="ghost small"
				onclick={() => (showWords = !showWords)}
				aria-expanded={showWords}
			>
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
							class="ghost small"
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
							+ {w.tag}{#if w.tracks}<span class="n">{formatCount(w.tracks)}</span>{/if}
						</button>
					{/each}
				</div>
			</div>
		{/if}
	</div>

	<div>
		<div class="row between">
			<label for="lyrics">Lyrics</label>
			<span class="faint small-text">{lines} sung line{lines === 1 ? '' : 's'}</span>
		</div>
		<div class="row tags">
			{#each SECTION_TAGS as tag (tag)}
				<button type="button" class="chip" onclick={() => insertTag(tag)}>{tag}</button>
			{/each}
		</div>
		<textarea
			id="lyrics"
			bind:this={lyricsEl}
			bind:value={app.request.lyrics}
			rows="12"
			spellcheck="false"
			placeholder={LYRICS_PLACEHOLDER}></textarea>
		<p class="hint">
			Section tags stay in English in every language. One line is one sung phrase; a stress mark
			helps a word that is often misread.
		</p>
	</div>

	<div>
		<div class="row between">
			<label for="duration">Length, at most</label>
			<span class="mono">{formatDuration(app.request.duration)}</span>
		</div>
		<input
			id="duration"
			type="range"
			min="10"
			max="480"
			step="5"
			bind:value={app.request.duration}
		/>
		<p class="hint">
			The model ends the song where the song ends; this only caps it. Every extra second costs
			generation time.
		</p>
	</div>
</section>

<style>
	.compose {
		display: grid;
		gap: 18px;
	}
	.head {
		justify-content: space-between;
	}
	.examples {
		width: auto;
		padding: 6px 10px;
		font-size: 0.85rem;
	}
	.between {
		justify-content: space-between;
		margin-bottom: 2px;
	}
	.between label {
		margin: 0;
	}
	.hint {
		margin: 6px 0 0;
		font-size: 0.78rem;
		color: var(--faint);
	}
	.words {
		margin-top: 10px;
		padding: 10px;
		border: 1px solid var(--line);
		border-radius: var(--radius-s);
		background: var(--bg-2);
	}
	.tabs {
		display: flex;
		flex-wrap: wrap;
		gap: 2px;
		margin-bottom: 8px;
	}
	.tabs .on {
		color: var(--text);
		background: var(--panel-2);
	}
	.chips {
		gap: 6px;
		max-height: 220px;
		overflow: auto;
	}
	.n {
		font-size: 0.68rem;
		color: var(--faint);
		margin-left: 3px;
		font-family: var(--mono);
	}
	.tags {
		gap: 6px;
		margin-bottom: 8px;
	}
	.small-text {
		font-size: 0.78rem;
	}
	textarea {
		font-family: var(--mono);
		font-size: 0.9rem;
	}
</style>
