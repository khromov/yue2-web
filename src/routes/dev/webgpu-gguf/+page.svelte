<script lang="ts">
	// Validation and benchmark page of the webgpu-gguf engine (not linked from the app).
	//   /dev/webgpu-gguf?models=http://localhost:8090&run=lm,nar,vae,rs,bench&model=yue2-3b&quant=Q6_K
	// `ref` defaults to <models>/_webgpu-gguf-ref (tools/webgpu-gguf/make-reference.mjs).
	// Results land in window.__wg ({ done, error, results, log }) for tools/webgpu-gguf/run-validate.mjs.
	import { onMount } from 'svelte';
	import type { DecoderId, ModelFamily } from '../../../lib/yue2/backend';
	import { getModelBaseOverride } from '../../../lib/yue2/models';

	let lines = $state<string[]>([]);
	let status = $state('idle');

	onMount(async () => {
		const q = new URL(location.href).searchParams;
		const base = getModelBaseOverride();
		const ref = q.get('ref') ?? (base ? `${base}/_webgpu-gguf-ref` : '');
		const run = (q.get('run') ?? 'lm').split(',');
		const model = (q.get('model') ?? 'yue2-3b') as ModelFamily;
		const quant = q.get('quant') ?? 'Q6_K';
		const decoders = (q.get('decoders') ?? 'map-vae,rs-x3-v1').split(',') as DecoderId[];
		const narT = (q.get('narT') ?? '250,1500,4500').split(',').map(Number);
		const prefix = Number(q.get('prefix') ?? 1500);
		const vaeSec = Number(q.get('vaeSec') ?? 60);
		const w = window as unknown as { __wg: Record<string, unknown> };
		const results: Record<string, unknown> = {};
		w.__wg = { done: false, results, log: lines };
		const log = (s: string) => {
			lines.push(s);
			console.log(s);
		};
		status = 'running';
		try {
			const v = await import('../../../lib/engines/webgpu-gguf/validate');
			const { WebGpuGgufBackend } = await import('../../../lib/engines/webgpu-gguf/engine');
			const b = new WebGpuGgufBackend();
			const info = await b.init();
			log(`adapter ${info.adapter}; f16 ${b.gpu.info.f16}; subgroups ${b.gpu.info.subgroups} (${b.gpu.info.subgroupMin}-${b.gpu.info.subgroupMax})`);
			results.device = { adapter: info.adapter, limits: info.limits };
			for (const r of run) {
				const t0 = performance.now();
				log(`== ${r} (${model} ${quant})`);
				if (r === 'lm') results.lm = await v.validateLM(b, ref, model, quant, log);
				else if (r === 'nar') results.nar = await v.validateNAR(b, ref, model, quant, log);
				else if (r === 'vae') results.vae = await v.validateVAE(b, ref, log);
				else if (r === 'rs')
					for (const d of decoders) results[`rs-${d}`] = await v.validateRS(b, ref, d, log);
				else if (r === 'kernels') results.kernels = await v.debugKernels(b, model, quant, log);
				else if (r === 'bench-gemm') results.benchGemm = await v.benchGemm(b, log);
				else if (r === 'tune-gemm')
					results.tuneGemm = await v.benchGemm(b, log, undefined, JSON.parse(q.get('tiles') ?? '[]'));
				else if (r === 'bench-ar') results.benchAR = await v.benchAR(b, model, quant, log);
				else if (r === 'bench-nar')
					results.benchNAR = await v.benchNAR(b, model, quant, narT, prefix, log);
				else if (r === 'bench-vae')
					for (const d of decoders) results[`benchVAE-${d}`] = await v.benchVAE(b, d, vaeSec, log);
				else if (r === 'profile-ar') {
					await b.loadAR(model, quant);
					await b.kvConfigure(3, 2048);
					const ids = Int32Array.from({ length: 512 }, (_, i) => 1000 + i);
					await b.arForward(0, ids, 151852, 32769);
					await b.kvCopy(0, 1);
					await b.kvCopy(0, 2);
					const sets = Int32Array.from([0, 1, 2]);
					const tok = Int32Array.from([160000, 160000, 160000]);
					results.profileDecode = await v.profileOnce(b, () => b.arForwardBatch(tok, sets, 151852, 32769));
					b.kvTrim(0, 0);
					results.profilePrefill = await v.profileOnce(b, () => b.arForward(0, ids, 151852, 32769));
					log(JSON.stringify(results.profileDecode));
					log(JSON.stringify(results.profilePrefill));
				} else if (r === 'profile-nar') {
					const T = narT[0];
					await b.loadAR(model, quant);
					await b.kvConfigure(1, Math.ceil(prefix / 256) * 256);
					await b.arForward(0, Int32Array.from({ length: prefix }, (_, i) => 1000 + i), 151852, 32769);
					await b.unloadAR();
					await b.loadNAR(model, quant);
					const x = new Float32Array(T * 64).map((_, i) => Math.sin(i));
					await b.narVelocity(x, T, prefix, 0, 0.5);
					results.profileNAR = await v.profileOnce(b, () => b.narVelocity(x, T, prefix, 0, 0.5));
					log(JSON.stringify(results.profileNAR));
				} else if (r === 'unload') {
					await b.unloadAR();
					await b.unloadNAR();
					await b.unloadVAE();
					await b.kvFree();
				}
				log(`   ${r}: ${((performance.now() - t0) / 1000).toFixed(1)} s, GPU now ${(b.gpu.bytes / 2 ** 20).toFixed(0)} MiB, peak ${(b.gpu.peak / 2 ** 20).toFixed(0)} MiB`);
			}
			results.peakGpuMB = Math.round(b.gpu.peak / 2 ** 20);
			await b.dispose();
			status = 'done';
		} catch (e) {
			const msg = e instanceof Error ? `${e.message}\n${e.stack}` : String(e);
			log(`ERROR: ${msg}`);
			w.__wg.error = msg;
			status = 'error';
		}
		w.__wg.done = true;
	});
</script>

<h1>webgpu-gguf validation</h1>
<p>Status: {status}</p>
<pre>{lines.join('\n')}</pre>
