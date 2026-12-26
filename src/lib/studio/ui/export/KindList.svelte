<!-- What to take out of the studio: one of five, each with a line on what it is good for. -->
<script lang="ts">
	import { exportTexts } from '../../i18n/export';
	import Icon from '../kit/Icon.svelte';
	import { KIND_ICONS, KINDS, type Kind } from './kinds';

	let { value, onchoose }: { value: Kind; onchoose: (kind: Kind) => void } = $props();

	const { t } = exportTexts;
	const group = $props.id();
</script>

<fieldset>
	<legend class="sr">{t('kind')}</legend>
	{#each KINDS as kind (kind)}
		<label class={{ on: kind === value }}>
			<input
				class="sr"
				type="radio"
				name={group}
				value={kind}
				checked={kind === value}
				onchange={() => onchoose(kind)}
			/>
			<span class="sign"><Icon name={KIND_ICONS[kind]} size={20} /></span>
			<span class="title">{t(`kind.${kind}`)}</span>
			<span class="what">{t(`kind.${kind}.what`)}</span>
		</label>
	{/each}
</fieldset>

<style>
	fieldset {
		display: grid;
		margin: 0;
		padding: 0;
		border: 1px solid var(--line);
		border-radius: var(--desk-radius);
		background: var(--panel);
		overflow: hidden;
	}
	label {
		position: relative;
		display: grid;
		grid-template-columns: 20px minmax(0, 1fr);
		column-gap: 12px;
		align-items: center;
		margin: 0;
		padding: 9px 14px 10px;
		letter-spacing: 0;
		color: var(--text);
		cursor: pointer;
		transition: background 0.15s;
	}
	label + label {
		border-top: 1px solid var(--line);
	}
	label:hover {
		background: var(--panel-2);
	}
	label.on {
		background: var(--panel-3);
	}
	.sign {
		grid-row: span 2;
		color: var(--faint);
	}
	.on .sign {
		color: var(--signal);
	}
	.title {
		font-size: 0.92rem;
		font-weight: 600;
		line-height: 1.35;
	}
	.what {
		font-size: 0.78rem;
		font-weight: 400;
		line-height: 1.35;
		color: var(--muted);
		text-wrap: pretty;
	}
	/* in a low window only the chosen one says more */
	@media (max-height: 820px) {
		label {
			padding-block: 7px 8px;
		}
		label:not(.on) .what {
			position: absolute;
			clip-path: inset(50%);
		}
		label:not(.on) .sign {
			grid-row: auto;
		}
	}
	label:has(:focus-visible) {
		outline: 2px solid var(--signal);
		outline-offset: -2px;
		border-radius: 8px;
	}
	.sr {
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip-path: inset(50%);
		white-space: nowrap;
	}
</style>
