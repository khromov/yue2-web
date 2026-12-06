<script lang="ts">
	import { tick } from 'svelte';
	import { app } from './app.svelte';
	import {
		categoryLabel,
		isLanguage,
		formatCount,
		searchTags,
		segmentAt,
		styleTags,
		suggestNext,
		type VocabTag,
		type Vocabulary
	} from './vocabulary';

	let { vocab }: { vocab: Vocabulary | null } = $props();

	let input: HTMLInputElement | undefined = $state();
	let caret = $state(0);
	let focused = $state(false);
	let open = $state(false);
	/** Highlighted suggestion; -1 = none, so Enter keeps a tag of your own as typed. */
	let active = $state(-1);
	const listId = 'style-suggestions';

	const segment = $derived(segmentAt(app.request.style, caret));
	const present = $derived(styleTags(app.request.style));
	/** Every tag of the line except the one being edited. */
	const others = $derived.by(() => {
		const out: string[] = [];
		let pos = 0;
		for (const part of app.request.style.split(',')) {
			const start = pos;
			pos += part.length + 1;
			if (start !== segment.start && part.trim()) out.push(part.trim());
		}
		return out;
	});
	const results = $derived.by((): VocabTag[] => {
		if (!vocab) return [];
		const exclude = new Set(others.map((t) => t.toLowerCase()));
		if (segment.text) return searchTags(vocab, segment.text, exclude, 10);
		return suggestNext(vocab, others, 10);
	});
	const showing = $derived(open && focused && results.length > 0);
	const heading = $derived(
		segment.text
			? null
			: results[0] && !isLanguage(results[0].category)
				? 'Often together with your tags'
				: 'A style line starts with the language'
	);
	const chips = $derived(
		present.map((t) => ({ text: t, known: vocab?.byLower.get(t.toLowerCase()) ?? null }))
	);

	function sync() {
		const next = input?.selectionStart ?? app.request.style.length;
		// Moving to another tag changes the list: nothing stays highlighted by accident
		if (segmentAt(app.request.style, next).start !== segment.start) active = -1;
		caret = next;
	}

	function accept(t: VocabTag) {
		const s = app.request.style;
		const { start, end } = segmentAt(s, caret);
		const before = s.slice(0, start);
		const after = s.slice(end);
		const lead = start > 0 ? ' ' : '';
		const mid = !!after.trim();
		const tail = mid ? '' : ', ';
		const next = `${before}${lead}${t.tag}${tail}${after}`;
		app.request.style = next;
		const pos = before.length + lead.length + t.tag.length + tail.length;
		active = -1;
		// Place the caret as soon as the new value is in the input, before the next key arrives
		void tick().then(() => {
			input?.focus();
			input?.setSelectionRange(pos, pos);
			caret = pos;
			// At the end, offer what comes next; in the middle of the line, stay out of the way
			open = !mid;
		});
	}

	function onkeydown(e: KeyboardEvent) {
		if (!showing) {
			if (e.key === 'ArrowDown' && vocab) {
				open = true;
				e.preventDefault();
			}
			return;
		}
		if (e.key === 'ArrowDown') {
			active = (active + 1) % results.length;
			e.preventDefault();
		} else if (e.key === 'ArrowUp') {
			active = active <= 0 ? results.length - 1 : active - 1;
			e.preventDefault();
		} else if ((e.key === 'Enter' || e.key === 'Tab') && active >= 0) {
			// Only a suggestion you picked completes; otherwise your own words stay as typed
			accept(results[Math.min(active, results.length - 1)]);
			e.preventDefault();
		} else if (e.key === 'Enter' || e.key === 'Escape') {
			open = false;
			if (e.key === 'Escape') e.preventDefault();
		}
	}

	function highlight(tag: string, q: string): [string, string, string] {
		const i = q ? tag.toLowerCase().indexOf(q.toLowerCase()) : -1;
		if (i < 0) return [tag, '', ''];
		return [tag.slice(0, i), tag.slice(i, i + q.length), tag.slice(i + q.length)];
	}
</script>

<div class="style-input">
	<input
		id="style"
		bind:this={input}
		type="text"
		role="combobox"
		aria-expanded={showing}
		aria-controls={listId}
		aria-autocomplete="list"
		aria-activedescendant={showing && active >= 0 ? `${listId}-${active}` : undefined}
		bind:value={app.request.style}
		placeholder="Language, genre, voice, instruments, mood, key, tempo"
		autocomplete="off"
		spellcheck="false"
		oninput={() => {
			sync();
			open = true;
			active = -1;
		}}
		onclick={() => {
			sync();
			open = true;
		}}
		onkeyup={(e) => {
			if (e.key === 'ArrowLeft' || e.key === 'ArrowRight' || e.key === 'Home' || e.key === 'End')
				sync();
		}}
		onfocus={() => {
			focused = true;
			sync();
		}}
		onblur={() => (focused = false)}
		{onkeydown}
	/>
	{#if showing}
		<ul
			class="list"
			id={listId}
			role="listbox"
			aria-label="Tags from the training data"
			onmousedown={(e) => e.preventDefault()}
		>
			{#if heading}<li class="heading faint" role="presentation">{heading}</li>{/if}
			{#each results as t, i (t.lower)}
				{@const [a, b, c] = highlight(t.tag, segment.text)}
				<li
					id={`${listId}-${i}`}
					role="option"
					aria-selected={i === active}
					class:active={i === active}
					onmousedown={(e) => {
						e.preventDefault();
						if (e.button === 0) accept(t);
					}}
					onmouseenter={() => (active = i)}
				>
					<span class="tag">{a}<mark>{b}</mark>{c}</span>
					<span class="cat">{categoryLabel(t.category)}</span>
					<span class="count mono" title={`${formatCount(t.sung)} of them with sung lyrics`}>
						{formatCount(t.tracks)}
					</span>
				</li>
			{/each}
		</ul>
	{/if}
</div>

{#if vocab && chips.length}
	<div class="row known" aria-label="Your tags in the training data">
		{#each chips as c, i (i)}
			{#if c.known}
				<span
					class="chip ok"
					title={`${categoryLabel(c.known.category)} · ${formatCount(c.known.tracks)} training tracks, ${formatCount(c.known.sung)} with lyrics`}
				>
					{c.text}<span class="n mono">{formatCount(c.known.tracks)}</span>
				</span>
			{:else}
				<span
					class="chip unknown"
					title="Your own tag: not in the training data, so the model has to guess what it means"
				>
					{c.text}<span class="n">?</span>
				</span>
			{/if}
		{/each}
	</div>
{/if}

<style>
	.style-input {
		position: relative;
	}
	.style-input input {
		padding: 13px 14px;
		font-size: 0.98rem;
		font-weight: 500;
	}
	.list {
		position: absolute;
		z-index: 30;
		left: 0;
		right: 0;
		top: calc(100% + 6px);
		margin: 0;
		padding: 6px;
		list-style: none;
		background: rgba(26, 26, 31, 0.97);
		backdrop-filter: blur(16px);
		border: 1px solid var(--line-2);
		border-radius: var(--radius-m);
		box-shadow:
			0 24px 60px rgba(0, 0, 0, 0.65),
			inset 0 1px 0 rgba(255, 255, 255, 0.05);
		max-height: 340px;
		overflow: auto;
		animation: drop 0.18s var(--ease-out);
	}
	@keyframes drop {
		from {
			opacity: 0;
			transform: translateY(-4px);
		}
	}
	.list li {
		display: grid;
		grid-template-columns: 1fr auto auto;
		gap: 12px;
		align-items: center;
		padding: 7px 10px;
		border-radius: 8px;
		cursor: pointer;
		font-size: 0.9rem;
	}
	.list li.heading {
		display: block;
		cursor: default;
		font-family: var(--mono);
		font-size: 0.66rem;
		text-transform: uppercase;
		letter-spacing: 0.14em;
		padding: 6px 10px 4px;
	}
	.list li.active {
		background: var(--signal-soft);
		box-shadow: inset 2px 0 0 var(--signal);
	}
	mark {
		background: none;
		color: var(--signal);
		font-weight: 700;
	}
	.cat {
		font-family: var(--mono);
		font-size: 0.66rem;
		text-transform: uppercase;
		letter-spacing: 0.08em;
		color: var(--faint);
	}
	.count {
		font-size: 0.76rem;
		color: var(--muted);
		min-width: 56px;
		text-align: right;
	}
	.active .count {
		color: var(--signal);
	}
	.known {
		gap: 6px;
		margin-top: 10px;
	}
	.known .chip {
		font-size: 0.76rem;
		padding: 3px 4px 3px 10px;
		gap: 7px;
	}
	.ok {
		color: var(--text);
		border-color: var(--line-2);
		background: linear-gradient(180deg, #1d1d23, #17171c);
	}
	.known .unknown {
		color: var(--muted);
		border-style: dashed;
		padding-right: 10px;
	}
	.n {
		font-size: 0.66rem;
		color: var(--faint);
	}
	.ok .n {
		padding: 1px 6px;
		border-radius: 999px;
		color: var(--signal);
		background: var(--signal-soft);
	}
	.unknown .n {
		color: var(--warn);
	}
</style>
