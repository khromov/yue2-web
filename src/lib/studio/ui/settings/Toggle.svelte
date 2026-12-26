<!-- On or off, at once: a checkbox as a switch. Its name is the row's label (`id`), or `label`. -->
<script lang="ts">
	let {
		id,
		checked,
		label,
		disabled = false,
		onchange
	}: {
		id?: string;
		checked: boolean;
		label?: string;
		disabled?: boolean;
		onchange: (on: boolean) => void;
	} = $props();
</script>

<input
	{id}
	type="checkbox"
	role="switch"
	autocomplete="off"
	aria-label={label}
	aria-describedby={id && `${id}-text`}
	{disabled}
	bind:checked={() => checked, onchange}
/>

<style>
	input {
		appearance: none;
		position: relative;
		width: 40px;
		height: 24px;
		border: 1px solid var(--line-2);
		border-radius: 999px;
		background: var(--well);
		cursor: pointer;
		transition:
			background 0.15s,
			border-color 0.15s;
	}
	input::before {
		content: '';
		position: absolute;
		top: 3px;
		left: 3px;
		width: 16px;
		height: 16px;
		border-radius: 50%;
		background: var(--faint);
		transition:
			transform 0.15s var(--ease-out),
			background 0.15s;
	}
	input:hover:not(:disabled) {
		border-color: #4a4a55;
	}
	input:checked {
		border-color: var(--signal);
		background: var(--signal);
	}
	input:checked::before {
		background: var(--signal-ink);
		transform: translateX(16px);
	}
	input:focus-visible {
		outline: 2px solid var(--signal);
		outline-offset: 2px;
		box-shadow: none;
	}
</style>
