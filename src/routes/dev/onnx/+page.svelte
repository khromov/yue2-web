<script lang="ts">
	// Dev page of the onnx-webgpu engine: capability probes, the backend test bench and the
	// benchmarks, driven by tools/onnx/browser/*.mjs (Playwright) through window.yue2onnx.
	import { onMount } from 'svelte';

	let status = $state('loading');

	onMount(async () => {
		const cap = await import('./cap');
		const bench = await import('./bench');
		const prof = await import('./profile');
		const perf = await import('./perf');
		const perfmha = await import('./perfmha');
		const e2e = await import('./e2e');
		const perfslot = await import('./perfslot');
		const worker = await import('./worker');
		const opfs = await import('./opfs');
		(window as unknown as Record<string, unknown>).yue2onnx = {
			...cap,
			...bench,
			...prof,
			...perf,
			...perfmha,
			...e2e,
			...perfslot,
			...worker,
			...opfs
		};
		status = 'ready';
	});
</script>

<h1>onnx-webgpu dev bench</h1>
<p id="status">{status}</p>
