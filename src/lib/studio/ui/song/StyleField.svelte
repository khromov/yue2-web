<!--
	The style line: tags in English with commas between, with those the model was trained on offered
	while one is typed, and those that go well with the ones there when none is.
-->
<script lang="ts">
	import { tick } from 'svelte';
	import { formatNumber } from '../../../i18n/i18n.svelte';
	import { categoryName } from '../../../ui/labels';
	import {
		loadVocabulary,
		searchTags,
		segmentAt,
		styleTags,
		suggestNext,
		type VocabTag,
		type Vocabulary
	} from '../../../ui/vocabulary';
	import { songTexts } from '../../i18n/song';
	import { studio } from '../../state/studio.svelte';
	import { indexAfterKey } from '../kit/roving';
	import StrongTags from './StrongTags.svelte';
	import { othersThan, withTag } from './style-line';

	const { t } = songTexts;
	const id = $props.id();
	const MOST = 9;

	const style = $derived(studio.project.style);
	let field: HTMLTextAreaElement;
	let vocab = $state.raw<Vocabulary | null>(null);
	let caret = $state(0);
	let open = $state(false);
	/** The offer the arrows are on; -1: none, so Enter leaves a tag of one's own as it is. */
	let active = $state(-1);

	const segment = $derived(segmentAt(style, caret));
	const others = $derived(othersThan(style, segment.start));
	const offers = $derived.by((): VocabTag[] => {
		if (!vocab) return [];
		if (!segment.text) return suggestNext(vocab, others, MOST);
		return searchTags(vocab, segment.text, new Set(others.map((o) => o.toLowerCase())), MOST);
	});
	const showing = $derived(open && offers.length > 0);
	/** Tags the model never met, but for the one that is being typed. */
	const unknown = $derived.by(() => {
		const { byLower } = vocab ?? {};
		if (!byLower) return [];
		return (open ? others : styleTags(style)).filter((tag) => !byLower.has(tag.toLowerCase()));
	});

	/** Half a megabyte from the net, once: when somebody first goes to the field. */
	function load() {
		if (!vocab)
			loadVocabulary()
				.then((v) => (vocab = v))
				.catch((e: unknown) => console.warn('No tags to offer:', e));
	}

	function follow() {
		const at = field.selectionStart ?? style.length;
		if (segmentAt(style, at).start !== segment.start) active = -1;
		caret = at;
	}

	function accept(tag: string) {
		const { line, at } = withTag(style, caret, tag);
		studio.edits.setStyle(line);
		active = -1;
		void tick().then(() => {
			field.focus();
			field.setSelectionRange(at, at);
			caret = at;
			// at the end what goes with it is offered; in the middle of the line nothing gets in the way
			open = at === line.length;
		});
	}

	function key(e: KeyboardEvent) {
		if (e.key === 'Enter') {
			e.preventDefault();
			if (showing && active >= 0) accept(offers[active].tag);
			else open = false;
		} else if (e.key === 'Escape' && open) {
			e.preventDefault();
			e.stopPropagation();
			open = false;
		} else if (e.key === 'Tab' && showing && active >= 0) {
			e.preventDefault();
			accept(offers[active].tag);
		} else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
			e.preventDefault();
			if (!showing) open = true;
			else
				active =
					indexAfterKey(e.key, active < 0 && e.key === 'ArrowUp' ? 0 : active, offers.length) ?? -1;
		}
	}
</script>

<div class="style" data-song="style">
	<div class="top">
		<label for={id}>{t('style.title')}</label>
		<StrongTags />
	</div>
	<div class="holder">
		<textarea
			bind:this={field}
			{id}
			rows="1"
			value={style}
			readonly={!studio.canEdit}
			placeholder={t('style.placeholder')}
			autocomplete="off"
			spellcheck="false"
			role="combobox"
			aria-expanded={showing}
			aria-controls="{id}-list"
			aria-autocomplete="list"
			aria-activedescendant={showing && active >= 0 ? `${id}-${active}` : undefined}
			aria-describedby={unknown.length ? `${id}-unknown` : undefined}
			onfocus={() => {
				load();
				follow();
			}}
			oninput={(e) => {
				// one line: what is pasted over several becomes tags of it
				const line = e.currentTarget.value.replace(/\s*\n+\s*/g, ', ');
				studio.edits.setStyle(line);
				if (line !== e.currentTarget.value) e.currentTarget.value = line;
				follow();
				open = true;
				active = -1;
			}}
			onclick={() => {
				follow();
				open = true;
			}}
			onkeyup={(e) => {
				if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) follow();
			}}
			onkeydown={key}
			onblur={() => {
				open = false;
				studio.edits.end();
			}}></textarea>
		{#if showing && studio.canEdit}
			<!-- the field keeps the focus, and has the keys -->
			<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
			<div class="float" onpointerdown={(e) => e.preventDefault()}>
				{#if !segment.text}<p>{t(others.length ? 'style.together' : 'style.language')}</p>{/if}
				<ul id="{id}-list" role="listbox" aria-label={t('style.offers')}>
					{#each offers as offer, i (offer.lower)}
						<li
							id="{id}-{i}"
							role="option"
							aria-selected={i === active}
							onpointermove={() => (active = i)}
							onclick={() => accept(offer.tag)}
						>
							<span>{offer.tag}</span>
							<small>{categoryName(offer.category)}</small>
							<small class="mono" title={t('style.tracks', { count: offer.tracks })}>
								{formatNumber(offer.tracks)}
							</small>
						</li>
					{/each}
				</ul>
			</div>
		{/if}
	</div>
	{#if unknown.length}
		<p class="hint" id="{id}-unknown">{t('style.unknown', { tags: unknown.join(', ') })}</p>
	{/if}
</div>

<style>
	/* as narrow as its column: the names of the strong tags end in dots before they widen it */
	.style {
		min-width: 0;
	}
	.top {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 24px;
		height: 24px;
		margin-bottom: 5px;
	}
	.top label {
		margin: 0;
	}
	.holder {
		position: relative;
	}
	textarea {
		display: block;
		min-height: 42px;
		padding: 9px 13px;
		border-radius: 9px;
		font-size: 0.95rem;
		font-weight: 450;
		line-height: 1.5;
		resize: none;
		field-sizing: content;
	}
	@supports not (field-sizing: content) {
		textarea {
			height: 64px;
		}
	}
	.float {
		position: absolute;
		z-index: 20;
		top: calc(100% + 5px);
		left: 0;
		width: min(440px, 100%);
		padding: 5px;
		border: 1px solid var(--line-2);
		border-radius: var(--desk-radius);
		background: var(--panel-2);
		box-shadow: var(--shadow-float);
	}
	.float p {
		padding: 6px 9px 4px;
		font-size: 0.74rem;
		color: var(--faint);
	}
	ul {
		margin: 0;
		padding: 0;
		list-style: none;
	}
	li {
		display: grid;
		grid-template-columns: 1fr auto 58px;
		gap: 12px;
		align-items: baseline;
		padding: 6px 9px;
		border-radius: 7px;
		cursor: pointer;
		font-size: 0.86rem;
	}
	li[aria-selected='true'] {
		background: #30303a;
	}
	small {
		font-size: 0.74rem;
		color: var(--muted);
	}
	.mono {
		text-align: right;
		color: var(--faint);
	}
</style>
