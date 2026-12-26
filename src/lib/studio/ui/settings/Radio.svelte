<!--
	The mark of one of several choices. With `cover` all of the positioned box around it can be pressed:
	what lies on that box and does something else (a link, a key) needs a z-index of its own.
-->
<script lang="ts">
	let {
		id,
		name,
		value,
		checked,
		disabled = false,
		cover = false,
		describedby,
		onchoose
	}: {
		id?: string;
		/** What the choices of one kind share. */
		name: string;
		value: string;
		checked: boolean;
		disabled?: boolean;
		cover?: boolean;
		describedby?: string;
		onchoose: () => void;
	} = $props();
</script>

<input
	{id}
	type="radio"
	{name}
	{value}
	{disabled}
	class={{ cover }}
	autocomplete="off"
	aria-describedby={describedby}
	{checked}
	onchange={onchoose}
/>

<style>
	input {
		appearance: none;
		flex: none;
		display: grid;
		place-items: center;
		width: 18px;
		height: 18px;
		margin: 2px 0 0;
		border: 1.5px solid var(--faint);
		border-radius: 50%;
		cursor: pointer;
	}
	input:disabled {
		cursor: not-allowed;
	}
	.cover::after {
		content: '';
		position: absolute;
		inset: 0;
		border-radius: inherit;
	}
	input:checked {
		border-color: var(--signal);
	}
	input:checked::before {
		content: '';
		width: 8px;
		height: 8px;
		border-radius: 50%;
		background: var(--signal);
	}
	input:focus-visible {
		outline: 2px solid var(--signal);
		outline-offset: 2px;
		box-shadow: none;
	}
</style>
