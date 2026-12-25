<!-- A stem by its sign and its name, the sign in its colour: how a stem is named anywhere. -->
<script lang="ts">
	import { commonTexts } from '../../i18n/common';
	import type { StemKind } from '../../model';
	import Icon from './Icon.svelte';
	import { stemIcon } from './stems';

	let {
		kind,
		name,
		size = 17
	}: {
		kind: StemKind;
		/** The track's own name; the kind's when left out. */
		name?: string;
		size?: number;
	} = $props();

	const { t } = commonTexts;
</script>

<span class="stem" data-stem={kind}>
	<Icon name={stemIcon(kind)} {size} /><span class="name">{name ?? t(`stem.${kind}`)}</span>
</span>

<style>
	.stem {
		display: inline-flex;
		align-items: center;
		gap: 8px;
		min-width: 0;
	}
	.stem > :global(svg) {
		color: var(--stem);
	}
	.name {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
</style>
