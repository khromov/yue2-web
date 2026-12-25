<!-- Whose work this is and under what terms, on the pages (the studio shows it in its settings). -->
<script lang="ts">
	import { asset } from '$app/paths';
	import { rich, t } from '../lib/i18n/i18n.svelte';
	import Rich from '../lib/i18n/Rich.svelte';
	import { BLOOD_SOURCE, RUACH } from '../lib/studio/ui/settings/blood';

	let {
		local = true,
		blood = false
	}: {
		/** The songs are made on this computer. */
		local?: boolean;
		/** The page offers a server with the Blood engine, whose licence asks for a notice of its own. */
		blood?: boolean;
	} = $props();

	/** The commit this build was made from, inlined by vite.config.ts: '' without git */
	const build = __BUILD_COMMIT__;
</script>

{#snippet ftw()}<a href="https://huggingface.co/goldhub/YuE2-RS-FTW-4.6B_v2">
		YuE2-RS-FTW-4.6B
	</a>{/snippet}
{#snippet map()}<a href="https://huggingface.co/m-a-p/YuE2-3B">YuE2-3B</a>{/snippet}
{#snippet cpp()}<a href="https://github.com/ServeurpersoCom/yue2.cpp">yue2.cpp</a>{/snippet}
<!-- the MP3 export's encoder: its notice, its license and its exact source ship with the site -->
{#snippet lame(text: string)}<a href={asset('licenses/NOTICE.txt')}>{text}</a>{/snippet}
{#snippet lgpl(text: string)}<a href={asset('licenses/lame/COPYING.txt')}>{text}</a>{/snippet}
{#snippet source(text: string)}<a href={asset('licenses/lame/lame-3.100-arseneyr-98db548.tar.gz')}>
		{text}
	</a>{/snippet}
<!-- the commit the site was built from: its short hash, as GitHub shows it -->
{#snippet commit()}<a class="mono" href="https://github.com/khromov/yue2-web/commit/{build}">
		{build.slice(0, 7)}
	</a>{/snippet}

{#snippet out(href: string, text: string)}
	<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- external page -->
	<a {href}>{text}</a>
{/snippet}
{#snippet engine(text: string)}{@render out(BLOOD_SOURCE, text)}{/snippet}

<footer>
	{#if blood}
		<div class="blood">
			<p lang="en">
				{RUACH.text} · {@render out(RUACH.link, RUACH.link)} · {RUACH.licence}
			</p>
			<p><Rich parts={rich('footer.blood')} slots={{ source: engine }} /></p>
		</div>
	{/if}
	<p>
		<Rich parts={rich('footer')} slots={{ ftw, map, cpp }} />
		{#if local}{t('footer.private')}{/if}
		<Rich parts={rich('footer.mp3')} slots={{ lame, lgpl, source }} />
		{#if build}<span class="version">
				<Rich parts={rich('footer.version')} slots={{ commit }} />
			</span>{/if}
	</p>
</footer>

<style>
	footer {
		font-size: 0.76rem;
		color: var(--faint);
		border-top: 1px solid var(--line);
		padding-top: 18px;
		margin-top: 10px;
		max-width: 920px;
	}
	footer a {
		color: var(--muted);
	}
	/* its licence wants it seen, not only there */
	.blood {
		display: grid;
		gap: 4px;
		margin-bottom: 12px;
		font-size: 0.84rem;
		line-height: 1.5;
		color: var(--muted);
		overflow-wrap: anywhere;
	}
	.blood a {
		color: var(--text);
	}
	/* "Version 1a2b3c4." stays on one line */
	.version {
		white-space: nowrap;
	}
</style>
