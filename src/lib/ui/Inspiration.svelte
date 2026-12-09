<script lang="ts">
	import { tick } from 'svelte';
	import { locale, t } from '../i18n/i18n.svelte';
	import { formatDuration } from './format';
	import {
		SONG_LANGUAGES,
		highlight,
		languageCode,
		languageName,
		loadSongs,
		queryWords,
		searchSongs,
		type Song,
		type SongIndex
	} from './inspiration';

	let { onpick }: { onpick: (song: Song) => void } = $props();

	/** Songs listed at once; the heading counts them all. */
	const LIMIT = 80;
	const listId = 'inspiration-songs';

	let input: HTMLInputElement | undefined = $state();
	let list: HTMLUListElement | undefined = $state();
	let index = $state.raw<SongIndex | null>(null);
	let failed = $state(false);
	/** A load is under way: no second one. */
	let loading = false;
	let query = $state('');
	/** The language filter: a song language, or '' for all of them. */
	let language = $state('');
	let open = $state(false);
	let focused = $state(false);
	/** Highlighted song; -1 = none. */
	let active = $state(-1);

	const words = $derived(queryWords(query));
	const result = $derived(index ? searchSongs(index, query, language || null, LIMIT) : null);
	const songs = $derived(result?.songs ?? []);
	const showing = $derived(open && focused);
	const heading = $derived.by(() => {
		if (failed) return t('compose.inspirationFailed');
		if (!result) return t('compose.inspirationLoading');
		if (!result.total) return t('compose.inspirationNone');
		return words.length
			? t('compose.inspirationMatches', { count: result.total })
			: t('compose.inspirationBrowse', { count: result.total });
	});

	function load() {
		if (index || loading) return;
		loading = true;
		failed = false;
		loadSongs()
			.then(
				(x) => (index = x),
				() => (failed = true)
			)
			.finally(() => (loading = false));
	}

	/**
	 * Opens the list. Every caller is an event of the focused input, which may have taken the focus
	 * before the app started (no focus event then). After a failed load, typing does not load again:
	 * a click, a focus or a key that asks for the list does.
	 */
	function show(retry = true) {
		focused = true;
		open = true;
		if (retry || !failed) load();
	}

	/** A new search or language starts the list at the top, at the best match. */
	function toTop() {
		active = -1;
		if (list) list.scrollTop = 0;
	}

	function close() {
		open = false;
		active = -1;
	}

	function pick(song: Song) {
		onpick(song);
		query = '';
		close();
	}

	/** Highlights a song from the keyboard and scrolls it into view (the pointer never scrolls). */
	function move(to: number) {
		active = to;
		void tick().then(() =>
			list?.querySelector(`#${listId}-${to}`)?.scrollIntoView({ block: 'nearest' })
		);
	}

	function onkeydown(e: KeyboardEvent) {
		// Keys that compose text in an input method (Japanese, Chinese…) are the input method's
		if (e.isComposing || e.keyCode === 229) return;
		const n = songs.length;
		if (!showing) {
			if (e.key === 'ArrowDown') {
				show();
				e.preventDefault();
			}
			return;
		}
		if (e.key === 'ArrowDown' && n) {
			move((active + 1) % n);
			e.preventDefault();
		} else if (e.key === 'ArrowUp' && n) {
			move(active <= 0 ? n - 1 : active - 1);
			e.preventDefault();
		} else if (e.key === 'Enter') {
			if (failed) load();
			// A typed search takes its best match; an empty one only a song you highlighted
			const i = active >= 0 ? active : words.length ? 0 : -1;
			if (i >= 0 && i < n) pick(songs[i]);
			e.preventDefault();
		} else if (e.key === 'Escape') {
			close();
			e.preventDefault();
		}
	}
</script>

<div class="inspiration">
	<div class="field-pill">
		<svg class="icon" viewBox="0 0 16 16" aria-hidden="true">
			<circle cx="7" cy="7" r="4.6" fill="none" stroke="currentColor" stroke-width="1.5" />
			<path
				d="m10.4 10.4 3.4 3.4"
				stroke="currentColor"
				stroke-width="1.5"
				stroke-linecap="round"
			/>
		</svg>
		<input
			bind:this={input}
			type="text"
			role="combobox"
			aria-label={t('compose.inspiration')}
			aria-expanded={showing}
			aria-controls={listId}
			aria-autocomplete="list"
			aria-activedescendant={showing && active >= 0 ? `${listId}-${active}` : undefined}
			placeholder={t('compose.inspirationPlaceholder')}
			bind:value={query}
			autocomplete="off"
			spellcheck="false"
			oninput={() => {
				show(false);
				toTop();
			}}
			onfocus={() => show()}
			onclick={() => show()}
			onblur={() => {
				focused = false;
				active = -1;
			}}
			{onkeydown}
		/>
		<select
			class="language"
			autocomplete="off"
			aria-label={t('compose.inspirationLanguage')}
			bind:value={language}
			onfocus={load}
			onchange={toTop}
		>
			<option value="">{t('compose.inspirationAllLanguages')}</option>
			{#each SONG_LANGUAGES as l (l)}
				<option value={l}>{languageName(l, locale())}</option>
			{/each}
		</select>
	</div>
	{#if showing}
		<!-- A press in the panel keeps the focus in the search, except on the list's scrollbar -->
		<div
			class="panel-drop"
			role="presentation"
			onmousedown={(e) => {
				if (e.target !== list) e.preventDefault();
			}}
		>
			<p class="heading" class:warn={failed} role="status">{heading}</p>
			<ul
				class="list"
				id={listId}
				bind:this={list}
				role="listbox"
				aria-label={t('compose.inspirationResults')}
			>
				{#each songs as song, i (song.id)}
					<li
						id={`${listId}-${i}`}
						role="option"
						tabindex="-1"
						aria-selected={i === active}
						class:active={i === active}
						onclick={() => pick(song)}
						onkeydown={(e) => {
							if (e.key === 'Enter') pick(song);
						}}
						onmousemove={() => {
							if (active !== i) active = i;
						}}
					>
						<span class="title" lang={languageCode(song.language)}>
							{#each highlight(song.title, words) as run, k (k)}
								{#if run.hit}<mark>{run.text}</mark>{:else}{run.text}{/if}
							{/each}
						</span>
						<span class="meta">{song.subgenre} · {languageName(song.language, locale())}</span>
						<span class="len mono">{formatDuration(song.duration)}</span>
					</li>
				{/each}
			</ul>
			<div class="foot">
				{#if result && result.total > songs.length}
					<p>{t('compose.inspirationMore', { count: result.total - songs.length })}</p>
				{/if}
				<p>{t('compose.inspirationAi')}</p>
			</div>
		</div>
	{/if}
</div>

<style>
	/* the popout is placed against the header row it sits in (Compose.svelte's .mod-head) */
	.inspiration {
		flex: 0 1 24rem;
		min-width: 13rem;
	}
	/* one pill: the search and its language filter */
	.field-pill {
		display: flex;
		align-items: center;
		background: var(--bg-2);
		border: 1px solid var(--line-2);
		border-radius: 999px;
		box-shadow: inset 0 2px 6px rgba(0, 0, 0, 0.35);
		transition:
			border-color 0.15s,
			box-shadow 0.15s;
	}
	.field-pill:hover {
		border-color: #45454f;
	}
	.field-pill:focus-within {
		border-color: var(--signal);
		box-shadow:
			inset 0 2px 6px rgba(0, 0, 0, 0.35),
			0 0 0 3px rgba(214, 255, 60, 0.22);
	}
	.icon {
		flex: none;
		width: 14px;
		height: 14px;
		margin-left: 12px;
		color: var(--faint);
	}
	.field-pill:focus-within .icon {
		color: var(--signal);
	}
	.field-pill input,
	.field-pill select {
		border: none;
		background-color: transparent;
		box-shadow: none;
		font-size: 0.82rem;
	}
	.field-pill input {
		flex: 1;
		min-width: 0;
		padding: 7px 8px;
	}
	.field-pill select {
		flex: none;
		width: auto;
		max-width: 46%;
		padding: 7px 30px 7px 10px;
		border-left: 1px solid var(--line-2);
		border-radius: 0 999px 999px 0;
		color: var(--muted);
		text-overflow: ellipsis;
	}
	.field-pill input:focus-visible,
	.field-pill select:focus-visible {
		box-shadow: none;
	}
	.field-pill select:focus-visible {
		color: var(--signal);
	}
	/* the popout, the header row's width: the songs scroll, the heading and the notes stay */
	.panel-drop {
		position: absolute;
		z-index: 30;
		left: 0;
		right: 0;
		top: calc(100% + 6px);
		display: flex;
		flex-direction: column;
		max-height: min(480px, 66vh);
		background: rgba(26, 26, 31, 0.97);
		backdrop-filter: blur(16px);
		border: 1px solid var(--line-2);
		border-radius: var(--radius-m);
		box-shadow:
			0 24px 60px rgba(0, 0, 0, 0.65),
			inset 0 1px 0 rgba(255, 255, 255, 0.05);
		overflow: hidden;
		animation: drop 0.18s var(--ease-out);
	}
	.heading {
		flex: none;
		margin: 0;
		padding: 10px 16px 4px;
		font-size: 0.76rem;
		color: var(--faint);
	}
	.heading.warn {
		color: var(--warn);
	}
	.list {
		flex: 1 1 auto;
		min-height: 0;
		margin: 0;
		padding: 2px 6px 6px;
		list-style: none;
		overflow: auto;
	}
	.list:empty {
		display: none;
	}
	.foot {
		flex: none;
		padding: 7px 16px 9px;
		border-top: 1px solid var(--line);
		font-size: 0.72rem;
		color: var(--faint);
	}
	.foot p {
		margin: 0;
	}
	.foot p + p {
		margin-top: 2px;
	}
	@keyframes drop {
		from {
			opacity: 0;
			transform: translateY(-4px);
		}
	}
	.list li {
		display: grid;
		grid-template-columns: minmax(0, 1fr) auto;
		column-gap: 12px;
		row-gap: 1px;
		align-items: center;
		padding: 7px 10px;
		border-radius: 8px;
		cursor: pointer;
	}
	.list li.active {
		background: var(--signal-soft);
		box-shadow: inset 2px 0 0 var(--signal);
	}
	.title {
		font-size: 0.9rem;
		font-weight: 600;
		color: var(--text);
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.meta {
		grid-column: 1;
		font-size: 0.76rem;
		color: var(--faint);
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.len {
		grid-column: 2;
		grid-row: 1 / span 2;
		font-size: 0.76rem;
		color: var(--muted);
	}
	.active .len {
		color: var(--signal);
	}
	mark {
		background: none;
		color: var(--signal);
		font-weight: 700;
	}
	@media (max-width: 520px) {
		.inspiration {
			flex: 1 1 100%;
		}
	}
</style>
