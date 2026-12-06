<script lang="ts">
	import { onMount } from 'svelte';
	import { app } from '../lib/ui/app.svelte';
	import CompareTable from '../lib/ui/CompareTable.svelte';
	import Compose from '../lib/ui/Compose.svelte';
	import ModelBar from '../lib/ui/ModelBar.svelte';
	import ProSettings from '../lib/ui/ProSettings.svelte';
	import RunPanel from '../lib/ui/RunPanel.svelte';
	import ScoreEditor from '../lib/ui/ScoreEditor.svelte';
	import StorageDialog from '../lib/ui/StorageDialog.svelte';
	import TakeCard from '../lib/ui/TakeCard.svelte';

	let storageOpen = $state(false);
	let ready = $state(false);

	onMount(() => {
		void app.init().then(() => (ready = true));
	});

	// Remember the form between visits
	$effect(() => {
		if (!ready) return;
		void JSON.stringify([app.mode, app.selection, app.request, app.keepSeeds]);
		const id = setTimeout(() => app.persist(), 300);
		return () => clearTimeout(id);
	});

	const gpuOk = $derived((app.gpu?.ok ?? false) || app.selection.engine === 'mock');
	const usesScore = $derived(
		app.mode === 'pro' && app.request.cot !== 'off' && !!app.request.abc.trim()
	);
</script>

<div class="page">
	<header class="top">
		<div class="brand">
			<span class="logo" aria-hidden="true">♪</span>
			<div>
				<h1>YuE2 <span class="faint">in your browser</span></h1>
				<p class="tag muted">Style and lyrics in, a full song out, made on your own GPU.</p>
			</div>
		</div>
		<div class="row right">
			{#if app.gpu}
				<span class="chip gpu" class:bad={!app.gpu.ok} title={app.gpu.adapter ?? app.gpu.reason}>
					{app.gpu.ok ? `WebGPU · ${app.gpu.adapter || 'ready'}` : 'No WebGPU'}
				</span>
			{/if}
			<div class="modes" role="radiogroup" aria-label="Mode">
				<button
					type="button"
					role="radio"
					aria-checked={app.mode === 'simple'}
					class:on={app.mode === 'simple'}
					onclick={() => (app.mode = 'simple')}
				>
					Simple
				</button>
				<button
					type="button"
					role="radio"
					aria-checked={app.mode === 'pro'}
					class:on={app.mode === 'pro'}
					onclick={() => (app.mode = 'pro')}
				>
					Pro
				</button>
			</div>
			<a
				class="gh faint"
				href="https://github.com/khromov/yue2-web"
				target="_blank"
				rel="noreferrer"
			>
				GitHub
			</a>
		</div>
	</header>

	{#if app.gpu && !app.gpu.ok}
		<div class="notice error">
			<strong>This browser can't run the model.</strong>
			{app.gpu.reason}
		</div>
	{/if}

	<main class="grid">
		<div class="col left">
			<ModelBar onStorage={() => (storageOpen = true)} />
			<Compose />
			{#if app.mode === 'pro'}
				<ScoreEditor />
				<ProSettings />
			{/if}
			<div class="actionbar panel" class:sticky={app.mode === 'pro'}>
				<button
					type="button"
					class="primary go"
					disabled={!gpuOk || app.busy || !ready}
					onclick={() => app.generate()}
				>
					{#if app.busy}Working…{:else if usesScore}Make the song from this score{:else}Make the
						song{/if}
				</button>
				<p class="faint small">
					{#if app.mode === 'simple'}
						Ruach Studio's preset: dual guidance 2.4 / 1.6, 48 steps, new seeds every time.
					{:else}
						{app.keepSeeds ? 'Seeds kept from the form.' : 'New seeds every run.'}
					{/if}
					A minute of music takes several minutes on a laptop GPU.
				</p>
			</div>
		</div>

		<div class="col right-col">
			<RunPanel />
			{#if app.takes.length}
				<section class="takes" aria-label="Your takes">
					<h2 class="section-title">Your takes</h2>
					{#each app.takes as take (take.id)}
						<TakeCard {take} />
					{/each}
				</section>
				<CompareTable />
			{:else if !app.run}
				<section class="panel empty">
					<h2>How it works</h2>
					<ol>
						<li>
							<strong>The score.</strong> The music tower writes an ABC score of your song: key, meter,
							tempo, sections, melody and chords.
						</li>
						<li>
							<strong>The music tokens.</strong> Following the style, the lyrics and its score, it writes
							25 semantic tokens per second.
						</li>
						<li>
							<strong>The sound.</strong> The sound tower turns them into acoustic latents by flow matching,
							and the decoder renders 48 kHz stereo.
						</li>
					</ol>
					<p class="faint">
						Everything runs in this tab on WebGPU. The weights (3–5 GB) download from Hugging Face
						on first use and stay cached. A GPU with 8 GB or more and a recent Chrome, Edge or
						Safari work best.
					</p>
				</section>
			{/if}
		</div>
	</main>

	<footer class="faint">
		<p>
			Models: <a href="https://huggingface.co/goldhub/YuE2-RS-FTW-4.6B">YuE2-RS-FTW-4.6B</a> by
			Ruach Studio (CC BY-NC-SA 4.0) and <a href="https://huggingface.co/m-a-p/YuE2-3B">YuE2-3B</a>
			by m-a-p (CC BY-NC 4.0); decoders by m-a-p and Ruach Studio (CC BY-NC 4.0). Non-commercial use only.
			Pipeline ported from
			<a href="https://github.com/ServeurpersoCom/yue2.cpp">yue2.cpp</a> (MIT). Weights are fetched from
			Hugging Face and never leave your machine; nothing you write is sent anywhere.
		</p>
	</footer>
</div>

<StorageDialog bind:open={storageOpen} />

<style>
	.page {
		max-width: 1320px;
		margin: 0 auto;
		padding: 20px 20px 40px;
		display: grid;
		gap: 18px;
	}
	.top {
		display: flex;
		justify-content: space-between;
		align-items: center;
		gap: 16px;
		flex-wrap: wrap;
	}
	.brand {
		display: flex;
		gap: 12px;
		align-items: center;
	}
	.logo {
		width: 42px;
		height: 42px;
		display: grid;
		place-items: center;
		border-radius: 12px;
		font-size: 1.4rem;
		color: var(--accent-ink);
		background: linear-gradient(135deg, var(--accent-2), var(--accent));
	}
	h1 {
		font-size: 1.35rem;
		font-weight: 750;
	}
	.tag {
		margin: 2px 0 0;
		font-size: 0.85rem;
	}
	.right {
		gap: 12px;
	}
	.gpu {
		max-width: 280px;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		color: var(--ok);
		border-color: rgba(111, 210, 154, 0.4);
	}
	.gpu.bad {
		color: var(--err);
		border-color: rgba(255, 107, 122, 0.4);
	}
	.modes {
		display: flex;
		background: var(--panel);
		border: 1px solid var(--line-2);
		border-radius: 999px;
		padding: 3px;
	}
	.modes button {
		border: none;
		border-radius: 999px;
		background: transparent;
		color: var(--muted);
		padding: 5px 16px;
	}
	.modes button.on {
		background: var(--accent);
		color: var(--accent-ink);
	}
	.gh {
		font-size: 0.85rem;
	}
	.grid {
		display: grid;
		grid-template-columns: minmax(0, 1.05fr) minmax(0, 1fr);
		gap: 18px;
		align-items: start;
	}
	.col {
		display: grid;
		gap: 14px;
	}
	.actionbar {
		display: grid;
		gap: 6px;
	}
	.actionbar.sticky {
		position: sticky;
		bottom: 12px;
		box-shadow: 0 10px 30px rgba(0, 0, 0, 0.45);
	}
	.go {
		font-size: 1.05rem;
		padding: 12px;
	}
	.small {
		margin: 0;
		font-size: 0.78rem;
	}
	.section-title {
		margin: 4px 2px 0;
	}
	.takes {
		display: grid;
		gap: 12px;
	}
	.empty ol {
		padding-left: 20px;
		display: grid;
		gap: 8px;
		color: var(--muted);
		font-size: 0.9rem;
	}
	.empty strong {
		color: var(--text);
	}
	footer {
		font-size: 0.78rem;
		border-top: 1px solid var(--line);
		padding-top: 14px;
	}
	footer a {
		color: var(--muted);
	}
	@media (max-width: 960px) {
		.grid {
			grid-template-columns: 1fr;
		}
	}
</style>
