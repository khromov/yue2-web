<!--
	A setting from less to more, lying down: its name and its value above, a notch where it rests.
	The browser's own range underneath (keys, touch and screen readers come with it); double-click
	leads back to rest.
-->
<script lang="ts">
	let {
		label,
		value = $bindable(0),
		min = 0,
		max = 1,
		step = 0.01,
		rest,
		text = String,
		note,
		disabled = false,
		oninput,
		onchange
	}: {
		label: string;
		value?: number;
		min?: number;
		max?: number;
		step?: number;
		/** Its usual value: marked, and where a double click leads. */
		rest?: number;
		/** The value in words or figures. */
		text?: (value: number) => string;
		/** One line under it. */
		note?: string;
		disabled?: boolean;
		oninput?: (value: number) => void;
		/** Once it is let go: a step to undo. */
		onchange?: (value: number) => void;
	} = $props();

	const id = $props.id();
	const share = (v: number) => Math.max(0, Math.min(1, (v - min) / (max - min)));
</script>

<div class="setting">
	<div class="head">
		<label for={id}>{label}</label>
		<output for={id}>{text(value)}</output>
	</div>
	<div class="line">
		{#if rest !== undefined}
			<!-- the thumb is 22 px wide and never leaves the track: the notch goes by its middle -->
			<span class="notch" style:left="calc(11px + {share(rest)} * (100% - 22px))"></span>
		{/if}
		<input
			{id}
			type="range"
			autocomplete="off"
			{min}
			{max}
			{step}
			{disabled}
			bind:value
			style:--fill="calc(11px + {share(value)} * (100% - 22px))"
			aria-valuetext={text(value)}
			aria-describedby={note ? `${id}-note` : undefined}
			oninput={() => oninput?.(value)}
			onchange={() => onchange?.(value)}
			ondblclick={() => {
				if (rest === undefined || disabled || value === rest) return;
				value = rest;
				oninput?.(rest);
				onchange?.(rest);
			}}
		/>
	</div>
	{#if note}<p class="hint" id="{id}-note">{note}</p>{/if}
</div>

<style>
	.head {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		gap: 12px;
	}
	label {
		margin: 0;
	}
	output {
		font-family: var(--mono);
		font-size: 0.78rem;
		color: var(--text);
	}
	.line {
		position: relative;
	}
	input {
		display: block;
		position: relative;
	}
	.notch {
		position: absolute;
		top: 21px;
		width: 1.5px;
		height: 6px;
		margin-left: -0.75px;
		background: var(--muted);
	}
	.hint {
		margin-top: 3px;
	}
</style>
