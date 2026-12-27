<!-- Where songs are made: this browser, or a server; what each is, and how to start Blood. -->
<script lang="ts">
	import { onMount } from 'svelte';
	import { external } from '../../../i18n/i18n.svelte';
	import Rich from '../../../i18n/Rich.svelte';
	import { formatDuration } from '../../../ui/format';
	import { MODELS } from '../../../yue2/models';
	import type { ModelFamily } from '../../../yue2/backend';
	import type { PlaceId } from '../../engine/types';
	import { commonTexts } from '../../i18n/common';
	import { settingsTexts } from '../../i18n/settings';
	import { studio } from '../../state/studio.svelte';
	import { refusalText, stateTexts } from '../../state/texts';
	import Icon from '../kit/Icon.svelte';
	import Segmented from '../kit/Segmented.svelte';
	import { toasts } from '../kit/toast-list.svelte';
	import {
		BLOOD_ADDRESS,
		BLOOD_HELP,
		SOURCE_LINK,
		START_BLOOD,
		SYSTEMS,
		systemOf,
		type System
	} from './blood';
	import Group from './Group.svelte';
	import Out from './Out.svelte';
	import Radio from './Radio.svelte';
	import Row from './Row.svelte';
	import RuachCredit from './RuachCredit.svelte';

	const { t, rich } = settingsTexts;
	const { setup } = studio;

	const server = $derived(setup.server);
	/** On this very computer, as the server itself says. */
	const near = $derived(!!server?.local);
	/** It came with the page, and has not said yet whether it is this computer. */
	const unknown = $derived(!server && setup.serverOwn);
	const blood = $derived(server?.engine === 'blood');
	/** What stands against the server, whether it is chosen or not. */
	const trouble = $derived(
		setup.serverUp === false
			? stateTexts.t('error.server-down')
			: setup.place !== 'server' || !setup.refusal
				? null
				: setup.refusal === 'server-old' || setup.refusal === 'server-no-model'
					? t(`place.${setup.refusal}`)
					: refusalText(setup.refusal)
	);
	const queue = $derived.by(() => {
		if (!server) return '';
		if (server.waiting) return t('place.queueWaiting', { count: server.waiting });
		return t(server.running ? 'place.queueRunning' : 'place.queueFree');
	});
	const models = $derived(
		server
			? (Object.keys(server.models) as ModelFamily[])
					.filter((m) => server.models[m]?.length)
					.map((m) => MODELS[m]?.params ?? m)
					.join(', ')
			: ''
	);

	const choose = (place: PlaceId) => setup.set({ place });

	let asking = $state(false);
	async function again() {
		asking = true;
		await setup.askServer();
		asking = false;
	}

	const working = $derived(studio.queue.busy || studio.gpu !== null);
	let freeing = $state(false);
	async function free() {
		freeing = true;
		await studio.freeGpu();
		freeing = false;
		toasts.show({ text: () => t('place.freed') });
	}

	const SYSTEM_NAMES: Record<System, string> = { mac: 'Mac', linux: 'Linux', windows: 'Windows' };
	let system = $state<System>('mac');
	onMount(() => {
		system = systemOf(navigator.userAgent);
	});

	let copied = $state<string | null>(null);
	async function copy(line: string) {
		try {
			await navigator.clipboard.writeText(line);
			copied = line;
		} catch {
			/* not allowed: the line can be marked and copied by hand */
		}
	}

	const words = 'GPU WebGPU Blood Metal Vulkan Mac Apple Linux Windows PC AMD server Dawn engine';
</script>

{#snippet source(text: string)}<Out href={SOURCE_LINK} {text} />{/snippet}
{#snippet address(text: string)}<Out href={BLOOD_ADDRESS} {text} />{/snippet}
{#snippet help(text: string)}<Out href={BLOOD_HELP} {text} />{/snippet}

{#snippet browser()}
	<strong>{t('place.browser')}</strong>
	<span class="text">{t('place.browserText')}</span>
	<dl>
		<dt>{t('place.card')}</dt>
		<dd class="mono">
			{#if setup.gpu?.ok}
				{setup.gpu.adapter || t('place.cardUnnamed')}
			{:else if setup.gpu}
				{t('place.cardNone')}
			{:else}
				{t('place.cardLooking')}
			{/if}
		</dd>
	</dl>
	{#if setup.gpu && !setup.gpu.ok}
		<span class="warn">
			<Icon name="warning" size={16} />
			{setup.gpu.reason ? external(setup.gpu.reason) : refusalText('no-webgpu')}
		</span>
	{/if}
{/snippet}

{#snippet far()}
	<strong>{t(near ? 'place.own' : unknown ? 'place.server' : 'place.remote')}</strong>
	{#if !unknown}
		<span class="text">{t(near ? 'place.ownText' : 'place.remoteText')}</span>
	{/if}
	{#if server}
		<dl>
			<dt>{t('place.engine')}</dt>
			<dd class="mono">
				{!blood ? 'WebGPU' : setup.fallback?.engine === 'cpp' ? 'Blood · C++ (ggml)' : 'Blood'}
			</dd>
			{#if server.gpu}
				<dt>{t('place.card')}</dt>
				<dd class="mono">{server.gpu}</dd>
			{/if}
			<dt>{t('place.models')}</dt>
			<dd class="mono">{models}</dd>
			<dt>{t('place.longest')}</dt>
			<dd class="mono">
				{formatDuration(setup.place === 'server' ? setup.longest : server.maxDuration)}
			</dd>
			<dt>{t('place.queue')}</dt>
			<dd>{queue}</dd>
		</dl>
	{:else if setup.serverUp === null}
		<span class="text">{t('place.asking')}</span>
	{/if}
	{#if trouble}
		<span class="warn"><Icon name="warning" size={16} />{trouble}</span>
	{/if}
	{#if setup.fallback}
		<span class="warn">
			<Icon name="warning" size={16} />
			{t(setup.fallback.engine === 'cpp' ? 'place.fallback' : 'place.fallbackMissing')}
		</span>
	{/if}
{/snippet}

<Group
	id="place"
	changed={setup.values.place !== 'auto'}
	onreset={() => setup.set({ place: 'auto' })}
>
	<Row
		label={t('group.place')}
		{words}
		text={t(setup.splitsThere ? 'place.splitThere' : 'place.splitHere')}
		wide
		bare
	>
		{#snippet more()}
			{#if !setup.canSplit}<p class="warn">
					<Icon name="warning" size={16} />{t('place.noSplit')}
				</p>{/if}
		{/snippet}
		{#if setup.serverOffered}
			<div class="places" role="radiogroup" aria-label={t('group.place')}>
				{#each ['browser', 'server'] as const as place (place)}
					<label class={['place', { chosen: setup.place === place }]}>
						<Radio
							name="settings-place"
							value={place}
							checked={setup.place === place}
							onchoose={() => choose(place)}
						/>
						<span class="facts">
							{#if place === 'browser'}{@render browser()}{:else}{@render far()}{/if}
						</span>
					</label>
				{/each}
			</div>
			{#if setup.serverUp === false}
				<button type="button" class="small" disabled={asking} onclick={again}>
					{commonTexts.t('tryAgain')}
				</button>
			{/if}
		{:else}
			<div class="place alone"><div class="facts">{@render browser()}</div></div>
		{/if}
	</Row>

	{#if blood}
		<Row label="Blood" words="Ruach Studio AGPL Metal Vulkan" wide><RuachCredit /></Row>
	{:else}
		<Row label={t('blood.title')} {words} wide>
			<div class="blood">
				<p><Rich parts={rich('blood.text')} slots={{ source }} /></p>
				<div>
					<Segmented
						label={t('blood.system')}
						options={SYSTEMS.map((value) => ({ value, label: SYSTEM_NAMES[value] }))}
						bind:value={system}
						size="s"
					/>
				</div>
				<ol>
					{#each START_BLOOD[system] as line, i (line)}
						<li>
							<code>{line}</code>
							<button
								type="button"
								class="small"
								aria-label="{t('blood.copy')}: {t('blood.line', { n: i + 1 })}"
								onclick={() => copy(line)}
							>
								{t(copied === line ? 'blood.copied' : 'blood.copy')}
							</button>
						</li>
					{/each}
				</ol>
				<p><Rich parts={rich('blood.then')} slots={{ address }} /></p>
				<p class="faint"><Rich parts={rich(`blood.needs.${system}`)} slots={{ help }} /></p>
			</div>
		</Row>
	{/if}

	<Row label={t('place.memory')} text={t('place.memoryText')} words="VRAM GPU">
		{#snippet more()}{#if working}<p>{t('busy')}</p>{/if}{/snippet}
		<button type="button" class="small" disabled={freeing || working} onclick={free}>
			{t('place.free')}
		</button>
	</Row>
</Group>

<style>
	.places {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 12px;
	}
	.place {
		position: relative;
		display: flex;
		gap: 14px;
		margin: 0;
		padding: 16px;
		border: 1px solid var(--line);
		border-radius: 10px;
		background: var(--bg-2);
		font-weight: 400;
		letter-spacing: 0;
		color: var(--text);
		transition: border-color 0.15s;
	}
	label.place {
		cursor: pointer;
	}
	label.place:hover {
		border-color: var(--line-2);
	}
	.place.chosen {
		border-color: var(--signal-line);
	}
	.facts {
		flex: 1;
		display: grid;
		align-content: start;
		gap: 6px;
		min-width: 0;
	}
	strong {
		font-size: 0.95rem;
		font-weight: 650;
	}
	.text {
		font-size: 0.82rem;
		line-height: 1.5;
		color: var(--muted);
		text-wrap: pretty;
	}
	dl {
		display: grid;
		grid-template-columns: max-content 1fr;
		gap: 4px 14px;
		margin: 6px 0 0;
		font-size: 0.8rem;
		line-height: 1.5;
	}
	dt {
		color: var(--faint);
	}
	dd {
		margin: 0;
		overflow-wrap: anywhere;
	}
	.warn {
		display: flex;
		gap: 8px;
		margin-top: 4px;
		font-size: 0.82rem;
		line-height: 1.5;
		color: var(--warn);
	}
	.warn :global(svg) {
		margin-top: 2px;
	}
	.places + button {
		margin-top: 12px;
	}
	.blood {
		display: grid;
		gap: 12px;
		font-size: 0.84rem;
		line-height: 1.55;
		color: var(--muted);
	}
	.blood p {
		max-width: 78ch;
		text-wrap: pretty;
	}
	.blood .faint {
		font-size: 0.78rem;
		color: var(--faint);
	}
	ol {
		display: grid;
		gap: 1px;
		margin: 0;
		padding: 0;
		border: 1px solid var(--line);
		border-radius: 9px;
		background: var(--line);
		list-style: none;
		overflow: hidden;
	}
	li {
		display: flex;
		align-items: center;
		gap: 14px;
		padding: 8px 8px 8px 14px;
		background: var(--well);
	}
	code {
		flex: 1;
		min-width: 0;
		font-family: var(--mono);
		font-size: 0.78rem;
		line-height: 1.6;
		color: var(--text);
		overflow-wrap: anywhere;
	}
	li button {
		flex: none;
	}
	@container settings (max-width: 620px) {
		.places {
			grid-template-columns: 1fr;
		}
	}
</style>
