<!-- How much of a model is on this computer, and the key that deletes it. -->
<script lang="ts">
	import { commonTexts } from '../../i18n/common';
	import { settingsTexts } from '../../i18n/settings';
	import { formatBytes } from '../../../ui/format';
	import Icon from '../kit/Icon.svelte';
	import IconButton from '../kit/IconButton.svelte';
	import { toasts } from '../kit/toast-list.svelte';
	import { asking } from '../shared/ask.svelte';
	import type { Presence } from './shelf';
	import type { Shelf } from './shelf.svelte';

	let {
		name,
		here,
		shelf,
		needed = true
	}: {
		name: string;
		/** null: not known yet. */
		here: Presence | null;
		shelf: Shelf;
		/** It would be downloaded: on a server it isn't, and a missing file is no news. */
		needed?: boolean;
	} = $props();

	const { t } = settingsTexts;

	async function remove(files: Presence) {
		const size = formatBytes(files.have);
		const yes = await asking.ask({
			title: t('files.deleteTitle'),
			text: t('files.deleteText', { name, size }),
			yes: commonTexts.t('delete')
		});
		if (yes && !(await shelf.remove(files.names)))
			toasts.show({ tone: 'error', text: () => t('files.deleteFailed') });
	}
</script>

{#if here && (needed || here.names.length)}
	<span class="state {here.state}">
		{#if here.state === 'there'}
			<Icon name="check" size={14} />{t('files.there')}
		{:else if here.state === 'partly'}
			<Icon name="download" size={14} />
			{t('files.partly', { have: formatBytes(here.have), size: formatBytes(here.size) })}
		{:else}
			{t('files.none')}
		{/if}
	</span>
	{#if here.names.length}
		<IconButton
			icon="trash"
			size="s"
			label={t('files.delete', { name })}
			why={shelf.locked && t('busy')}
			onclick={() => remove(here)}
		/>
	{/if}
{/if}

<style>
	.state {
		display: inline-flex;
		align-items: center;
		gap: 5px;
		font-size: 0.78rem;
		color: var(--faint);
		white-space: nowrap;
	}
	.there {
		color: var(--text);
	}
	.partly {
		color: var(--warn);
	}
</style>
