<!--
	The language switch: a pill in the top bar showing the current language, over a native select
	(keyboard, screen readers and the phone's own picker come with it). "Automatic" follows the
	browser and forgets any language picked before.
-->
<script lang="ts">
	import { detectedLocale, locale, localeChoice, setLocale, t } from '../i18n/i18n.svelte';
	import { isLocale, LOCALE_NAMES, LOCALE_SHORT, LOCALES } from '../i18n/locales';

	// Also named in English outside English, so anyone can find the way back
	const label = $derived(locale() === 'en' ? t('top.language') : `${t('top.language')} (Language)`);
</script>

<div class="lang" title={label}>
	<svg class="globe" viewBox="0 0 16 16" aria-hidden="true">
		<g fill="none" stroke="currentColor" stroke-width="1.3">
			<circle cx="8" cy="8" r="6.2" />
			<ellipse cx="8" cy="8" rx="2.7" ry="6.2" />
			<path d="M1.8 8h12.4" />
		</g>
	</svg>
	<span class="name" aria-hidden="true">{LOCALE_NAMES[locale()]}</span>
	<span class="short" aria-hidden="true">{LOCALE_SHORT[locale()]}</span>
	<select
		autocomplete="off"
		aria-label={label}
		value={localeChoice()}
		onchange={(e) => {
			const v = e.currentTarget.value;
			setLocale(isLocale(v) ? v : 'auto');
		}}
	>
		<option value="auto">
			{t('top.languageAuto', { language: LOCALE_NAMES[detectedLocale()] })}
		</option>
		{#each LOCALES as l (l)}
			<option value={l} lang={l}>{LOCALE_NAMES[l]}</option>
		{/each}
	</select>
</div>

<style>
	.lang {
		position: relative;
		display: inline-flex;
		align-items: center;
		gap: 7px;
		padding: 6px 30px 6px 11px;
		border-radius: 999px;
		border: 1px solid var(--line-2);
		background: var(--bg-2)
			url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='10' height='7' viewBox='0 0 12 8'%3E%3Cpath d='M1 1.5 6 6.5l5-5' fill='none' stroke='%23b0afb9' stroke-width='1.8' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E")
			no-repeat right 11px center;
		color: var(--muted);
		font-size: 0.82rem;
		font-weight: 500;
		line-height: 1.3;
		white-space: nowrap;
		transition:
			color 0.15s,
			border-color 0.15s;
	}
	.lang:hover {
		color: var(--text);
		border-color: #4a4a55;
	}
	/* the select is invisible: its focus shows on the pill */
	.lang:has(select:focus-visible) {
		outline: 2px solid var(--signal);
		outline-offset: 2px;
		color: var(--text);
	}
	.globe {
		width: 15px;
		height: 15px;
		flex: none;
	}
	.short {
		display: none;
		font-family: var(--mono);
		font-size: 0.74rem;
		letter-spacing: 0.06em;
	}
	select {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
		margin: 0;
		padding: 0;
		border: 0;
		border-radius: inherit;
		box-shadow: none;
		background: none;
		opacity: 0;
		cursor: pointer;
		font: inherit;
	}
	@media (max-width: 720px) {
		.lang {
			padding: 6px 26px 6px 10px;
			background-position: right 9px center;
		}
		.name {
			display: none;
		}
		.short {
			display: inline;
		}
	}
</style>
