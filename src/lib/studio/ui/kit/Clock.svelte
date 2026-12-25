<!--
	A readout in dots: the time played, the bar and beat. While `running`, `read` is asked before every
	frame and only the text changes; otherwise it follows whatever `read` looks at. clock.ts writes the
	two usual texts. Never announced by itself: it would talk all the time.
-->
<script lang="ts">
	import { createSubscriber } from 'svelte/reactivity';
	import { onFrame } from './frames';

	let {
		label,
		read,
		running = false,
		size = 'm',
		caption = false,
		widest
	}: {
		/** "Time", "Bar" */
		label: string;
		read: () => string;
		running?: boolean;
		size?: 's' | 'm' | 'l';
		/** Show the label under it too. */
		caption?: boolean;
		/** The longest text it can show ("0:00.0"): it keeps that width. */
		widest?: string;
	} = $props();

	/** Whatever asks it is worked out anew before every frame. */
	const everyFrame = createSubscriber(onFrame);
	const text = $derived.by(() => {
		if (running) everyFrame();
		return read();
	});
	/** The face's own point and colon are crosses of dots: ours are square. */
	const pieces = $derived(text.split(/([.:])/).filter(Boolean));

	const width = $derived.by(() => {
		if (!widest) return undefined;
		const marks = widest.replace(/[^.:]/g, '').length;
		return `calc(${widest.length - marks}ch + ${marks * 0.36}em)`;
	});
</script>

<div class="clock {size}" role="timer" aria-label={label} aria-live="off">
	<span class="lcd" style:min-width={width}>
		{#each pieces as p, i (i)}{#if p === '.' || p === ':'}<i class={{ two: p === ':' }}>
					{p}
				</i>{:else}{p}{/if}{/each}
	</span>
	{#if caption}<span class="caption" aria-hidden="true">{label}</span>{/if}
</div>

<style>
	.clock {
		display: inline-flex;
		flex-direction: column;
		align-items: flex-end;
		line-height: 1;
	}
	.lcd {
		font-size: 1.5rem;
		letter-spacing: 0;
		text-align: right;
		white-space: nowrap;
		color: var(--text);
	}
	i {
		display: inline-block;
		width: 0.36em;
		color: transparent;
		background: linear-gradient(var(--text), var(--text)) 50% 0.74em / 0.12em 0.12em no-repeat;
	}
	i.two {
		background:
			linear-gradient(var(--text), var(--text)) 50% 0.62em / 0.12em 0.12em no-repeat,
			linear-gradient(var(--text), var(--text)) 50% 0.3em / 0.12em 0.12em no-repeat;
	}
	.s .lcd {
		font-size: 1.05rem;
	}
	.l .lcd {
		font-size: 2.6rem;
	}
	.caption {
		margin-top: 4px;
		font-size: 0.7rem;
		color: var(--faint);
	}
</style>
