<script lang="ts">
	// Dev page of the onnx-webgpu engine: capability probes, the backend test bench and the
	// benchmarks, driven by tools/onnx/browser/*.mjs (Playwright) through window.yue2onnx.
	// It ships with the static site but stays inert unless the page is served from this machine:
	// its helpers clear OPFS, persist a model mirror and run multi-GB probes.
	import { onMount } from 'svelte';

	let status = $state('loading');

	function isLocal(host: string): boolean {
		return (
			host === 'localhost' || host === '[::1]' || host === '::1' || /^127(\.\d+){3}$/.test(host)
		);
	}

	onMount(async () => {
		if (!isLocal(location.hostname)) {
			status = 'disabled: the dev bench only runs on localhost';
			return;
		}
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
