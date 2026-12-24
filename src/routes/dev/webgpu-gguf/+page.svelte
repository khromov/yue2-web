<script lang="ts">
	// Validation and benchmark page of the webgpu-gguf engine (not linked from the app).
	//   /dev/webgpu-gguf?models=http://localhost:8090&run=lm,nar,vae,rs,bench&model=yue2-3b&quant=Q6_K
	// `ref` defaults to <models>/_webgpu-gguf-ref (tools/webgpu-gguf/make-reference.mjs).
	// Results land in window.__wg ({ done, error, results, log }) for tools/webgpu-gguf/run-validate.mjs.
	// run=outputs returns raw outputs on fixed inputs (results.outputs, base64) for the bit-identity
	// check: run-validate.mjs --save-outputs DIR / --compare-outputs DIR.
	// The page ships with the static build but does nothing unless it is served from this machine:
	// its query string would otherwise start downloads and GPU work on load.
	import { onMount } from 'svelte';
	import type { DecoderId, ModelFamily } from '../../../lib/yue2/backend';
	import { getModelBaseOverride } from '../../../lib/yue2/models';
	import type { GemmShape } from '../../../lib/engines/webgpu-gguf/kernels';

	let lines = $state<string[]>([]);
	let status = $state('idle');
	const local = /^(localhost|127(\.\d{1,3}){3}|\[::1\])$/.test(globalThis.location?.hostname ?? '');

	onMount(async () => {
		if (!local) {
			status = 'disabled';
			(window as unknown as { __wg: Record<string, unknown> }).__wg = {
				done: true,
				error: 'disabled: not served from localhost'
			};
			return;
		}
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
		let b: import('../../../lib/engines/webgpu-gguf/engine').WebGpuGgufBackend | null = null;
		// --paced 1 / 0 (run-validate.mjs): paced mode on or off; else the device's default
		const pacedArg = q.get('paced');
		const pacedPref = pacedArg === '1' ? true : pacedArg === '0' ? false : null;
		try {
			if (run[0] === 'song') {
				// The app's path: the engine worker running the shared pipeline
				const { EngineClient } = await import('../../../lib/yue2/client');
				const { defaultRequest, PRESETS } = await import('../../../lib/yue2/request');
				const { encodeWav } = await import('../../../lib/yue2/wav');
				const client = new EngineClient();
				try {
					const { isIpad } = await import('../../../lib/engines/webgpu-gguf/pacing');
					await client.configure(base, pacedPref, isIpad());
					const req = defaultRequest();
					const preset = PRESETS.find((x) => x.id === (q.get('preset') ?? 'ruach'))!;
					Object.assign(req, structuredClone(preset.values));
					req.duration = Number(q.get('duration') ?? 10);
					if (q.has('fast')) req.fast = q.get('fast') !== '0';
					req.lmSeed = Number(q.get('lmSeed') ?? 42);
					req.seed = Number(q.get('seed') ?? 42);
					if (q.get('steps')) req.steps = Number(q.get('steps'));
					if (q.get('cot')) req.cot = q.get('cot') as typeof req.cot;
					const sel = {
						engine: 'webgpu-gguf' as const,
						model,
						weights: quant,
						decoder: decoders[0]
					};
					let last = '';
					const t0 = performance.now();
					const res = await client.generate(sel, req, (e) => {
						if (e.type === 'stage' || e.type === 'log')
							log(`[${e.type}] ${'label' in e ? e.label : e.message}`);
						else if (e.type === 'progress') {
							const k = `${e.stage} ${Math.floor((10 * e.done) / e.total)}`;
							if (k !== last) log(`  ${e.stage} ${e.done}/${e.total}`);
							last = k;
						}
					});
					const a = res.audio;
					let peak = 0,
						ss = 0,
						nan = 0;
					for (const x of a) {
						if (!Number.isFinite(x)) nan++;
						else {
							peak = Math.max(peak, Math.abs(x));
							ss += x * x;
						}
					}
					const wav = new Uint8Array(await encodeWav(a, 2, 48000, 'wav16').arrayBuffer());
					let bin = '';
					for (let i = 0; i < wav.length; i += 0x8000)
						bin += String.fromCharCode(...wav.subarray(i, i + 0x8000));
					results.song = {
						ms: Math.round(performance.now() - t0),
						frames: res.frames,
						seconds: res.frames / 25,
						score: res.score,
						tokens: res.tokens,
						timings: res.timings,
						peak,
						rms: Math.sqrt(ss / a.length),
						nonFinite: nan,
						request: { ...req, lyrics: undefined }
					};
					results.songWav = btoa(bin);
					log(JSON.stringify(res.timings));
					status = 'done';
					w.__wg.done = true;
					return;
				} finally {
					client.terminate();
				}
			}
			const v = await import('../../../lib/engines/webgpu-gguf/validate');
			const { WebGpuGgufBackend } = await import('../../../lib/engines/webgpu-gguf/engine');
			const bk = new WebGpuGgufBackend();
			b = bk;
			const info = await b.init();
			// simulate a device with less workgroup memory: f16x32 attention, smaller GEMM/conv tiles
			const wg = Number(q.get('wgmem') ?? 0);
			if (wg > 0 && wg < b.gpu.wgMem) {
				const { Backbone } = await import('../../../lib/engines/webgpu-gguf/model');
				b.gpu.info.limits.maxComputeWorkgroupStorageSize = wg;
				b.lm.dispose();
				b.lm = new Backbone(b.gpu);
				log(
					`workgroup memory limited to ${wg} bytes, GEMM tile ${b.lm.gemmShape.BM}x${b.lm.gemmShape.BN}`
				);
			}
			// force the paths other GPUs take: no subgroups (shared-memory reductions), f32 attention
			if (q.get('subgroups') === '0') b.gpu.info.subgroups = false;
			const flash = q.get('flash');
			if (flash === 'f32' || flash === 'f16x32' || flash === 'f16x64') b.lm.flashVariant = flash;
			// decode steps: replay=0 dispatches each step anew; replayCheck=1 runs every replayed
			// step immediately too and fails on any differing logit bit
			if (q.get('replay') === '0') b.lm.replay = false;
			// --paced 1 / 0: paced mode on or off (else this device's default); the same outputs
			const { isIpad } = await import('../../../lib/engines/webgpu-gguf/pacing');
			log(`paced: ${b.setPacing(pacedPref, isIpad())}`);
			if (q.get('replayCheck') === '1') b.lm.replayCheck = true;
			// kernels=all: every fast kernel, not only those this GPU gains from (fastprofile.ts);
			// kernels={"decode":false,...}: that profile with changes
			const kernels = q.get('kernels');
			if (kernels) {
				const { ALL_FAST } = await import('../../../lib/engines/webgpu-gguf/fastprofile');
				const change = kernels === 'all' ? {} : (JSON.parse(kernels) as Partial<typeof ALL_FAST>);
				b.lm.setProfile({ ...ALL_FAST, ...change });
			}
			// tuning: smallGrid=N (grids of fewer workgroups take the small GEMM tile), tile={GemmShape}
			// for both modes' large tile
			if (q.has('smallGrid')) b.lm.smallGrid = Number(q.get('smallGrid'));
			if (q.has('tile')) b.lm.gemmShape = b.lm.fastShape = JSON.parse(q.get('tile')!) as GemmShape;
			// halfTile={GemmShape}: the large tile of the sound tower's f16 GEMM
			if (q.has('halfTile')) b.lm.halfShape = JSON.parse(q.get('halfTile')!) as GemmShape;
			// fast=0: the exact kernels (bit-identical to the engine before fast mode); default on
			await b.setFastMode(q.get('fast') !== '0');
			log(`fast mode ${b.lm.fast ? 'on' : 'off'}: ${JSON.stringify(b.lm.fastPaths())}`);
			const { selfTest } = await import('../../../lib/engines/webgpu-gguf/fastcheck');
			log(`fast mode self-test, rel. RMS from exact: ${JSON.stringify(selfTest.measured)}`);
			log(`flash attention ${b.lm.flashVariant}, subgroups used ${b.lm.useSubgroups}`);
			log(
				`adapter ${info.adapter}; f16 ${b.gpu.info.f16}; subgroups ${b.gpu.info.subgroups} (${b.gpu.info.subgroupMin}-${b.gpu.info.subgroupMax})`
			);
			results.device = { adapter: info.adapter, limits: info.limits };
			// the longest waits between the page's frames, per run: does the display get the GPU?
			let gaps: number[] = [];
			let lastFrame = 0;
			const frame = (t: number) => {
				if (lastFrame) gaps.push(t - lastFrame);
				lastFrame = t;
				if (!w.__wg.done) requestAnimationFrame(frame);
			};
			requestAnimationFrame(frame);
			for (const r of run) {
				gaps = [];
				const t0 = performance.now();
				log(`== ${r} (${model} ${quant})`);
				if (r === 'lm') results.lm = await v.validateLM(b, ref, model, quant, log);
				else if (r === 'nar') results.nar = await v.validateNAR(b, ref, model, quant, log);
				else if (r === 'vae') results.vae = await v.validateVAE(b, ref, log);
				else if (r === 'rs')
					for (const d of decoders) results[`rs-${d}`] = await v.validateRS(b, ref, d, log);
				else if (r === 'rs128') {
					// a device with a 128 MiB binding limit: smaller tiles, the same samples
					await b.unloadVAE();
					b.gpu.bindingLimit = 128 * 2 ** 20;
					try {
						for (const d of decoders) results[`rs128-${d}`] = await v.validateRS(b, ref, d, log);
					} finally {
						await b.unloadVAE();
						b.gpu.bindingLimit = null;
					}
				} else if (r === 'outputs') {
					// bit-identity baseline: raw outputs on fixed inputs (run-validate.mjs saves / compares)
					// --bindingLimit BYTES: behave like a GPU with smaller buffers (e.g. 134217728)
					const limit = Number(q.get('bindingLimit') ?? 0);
					if (limit) b.gpu.bindingLimit = limit;
					log(`binding limit: ${(b.gpu.maxBinding / 2 ** 20).toFixed(0)} MiB`);
					const o = await v.captureOutputs(
						b,
						ref,
						model,
						quant,
						decoders,
						log,
						Number(q.get('vaeCore') ?? 0),
						(q.get('sections') ?? 'ar,each,nar,vae').split(',')
					);
					if (b.lm.replayCheck)
						log(
							`replay check: ${b.lm.replayChecks} replayed decode steps equal their immediate run`
						);
					const gs = b.lm.graphStats;
					log(`decode recordings: ${gs.recorded} made, ${gs.replayed} steps replayed`);
					results.outputs = Object.fromEntries(
						Object.entries(o).map(([k, a]) => [
							k,
							`${a instanceof Int32Array ? 'i32' : 'f32'}:${v.toBase64(a)}`
						])
					);
				} else if (r === 'tiles') results.tiles = await v.tileParity(b, model, quant, log);
				else if (r === 'kernels') results.kernels = await v.debugKernels(b, model, quant, log);
				else if (r === 'formats') results.formats = await v.validateFormats(b, log);
				else if (r === 'attention') results.attention = await v.validateAttention(b, log);
				else if (r === 'sparsity')
					results.sparsity = await v.attentionSparsity(b, ref, model, quant, log);
				else if (r === 'tune-flash')
					// variants=[{name, kernels}, ...] in turns over narT[0] + 2 rows and prefix cached keys
					results.tuneFlash = await v.tuneFlash(
						b,
						log,
						JSON.parse(
							q.get('variants')!
						) as import('../../../lib/engines/webgpu-gguf/validate').FlashVariant[],
						narT[0] + 2,
						prefix,
						Number(q.get('rounds') ?? 5),
						Number(q.get('reps') ?? 2)
					);
				else if (r === 'bench-sgmat')
					// a probe: the GEMM on Chrome's experimental subgroup matrices next to the stock one
					results.subgroupMatrix = await v.benchSubgroupMatrix(
						b,
						log,
						(JSON.parse(q.get('shapes') ?? '[[1024,2048,4096]]') as number[][])[0],
						Number(q.get('rounds') ?? 7),
						Number(q.get('reps') ?? 8)
					);
				else if (r === 'nar-drift') results.narDrift = await v.narDrift(b, ref, model, quant, log);
				else if (r === 'half-range')
					results.halfRange = await v.halfRange(b, ref, model, quant, log);
				else if (r === 'robust') {
					// last: it destroys the device
					results.robust = await v.validateRobust(bk, model, quant, log);
					break;
				} else if (r === 'bench-gemm') results.benchGemm = await v.benchGemm(b, log);
				else if (r.startsWith('bench-gemv')) {
					// bench-gemv-<unroll>-<lanes> (the exact GEMV's knobs: run it with fast=0)
					const { GEMV_TUNE } = await import('../../../lib/engines/webgpu-gguf/kernels');
					const [u, l] = r.split('-').slice(2).map(Number);
					if (u) GEMV_TUNE.unroll = u;
					if (l) GEMV_TUNE.lanes = l;
					log(`GEMV ${JSON.stringify(GEMV_TUNE)}`);
					results[r] = await v.benchGemm(b, log, [
						[1, 2048, 4096],
						[1, 2048, 2048],
						[1, 2048, 12288],
						[1, 6144, 2048],
						[3, 2048, 4096],
						[3, 6144, 2048],
						[1, 2048, 32769]
					]);
				} else if (r === 'tune-gemm' && q.has('variants'))
					// the sound tower's GEMM: variants=[{name, tile, kernels}, ...] in turns over rounds=N
					// rounds of reps=N products, shapes=[[M,K,N], ...], fmts=q6k,q8,f32
					results.tuneGemm = await v.tuneGemm(
						b,
						log,
						JSON.parse(
							q.get('variants')!
						) as import('../../../lib/engines/webgpu-gguf/validate').GemmVariant[],
						JSON.parse(q.get('shapes') ?? '[[1024,2048,4096]]') as number[][],
						(q.get('fmts') ?? 'q6k').split(',') as ('q6k' | 'q8' | 'f32')[],
						Number(q.get('rounds') ?? 5),
						Number(q.get('reps') ?? 8)
					);
				else if (r === 'tune-gemm')
					results.tuneGemm = await v.benchGemm(
						b,
						log,
						undefined,
						JSON.parse(q.get('tiles') ?? '[]') as GemmShape[]
					);
				else if (r === 'bench-ar') results.benchAR = await v.benchAR(b, model, quant, log);
				else if (r === 'bench-decode-ab')
					results.decodeAB = await v.benchDecodeAB(b, model, quant, log);
				else if (r === 'bench-guess')
					// guessed score tokens: ms per forward of 1 to 4 rows of one set (prefix=N: KV rows)
					results.benchGuess = await v.benchGuess(
						b,
						model,
						quant,
						log,
						q.has('prefix') ? prefix : 1000,
						Number(q.get('rounds') ?? 6)
					);
				else if (r === 'score-ab')
					// the score stage with guessed tokens and with a forward a token, in turns:
					// lmSeed=42,43 (seeds), rounds=N, maxTokens=N (shorter scores)
					results.scoreAB = await v.scoreAB(
						b,
						{ engine: 'webgpu-gguf', model, weights: quant, decoder: decoders[0] },
						log,
						{
							fast: b.lm.fast,
							seeds: (q.get('lmSeed') ?? '42').split(',').map(Number),
							rounds: Number(q.get('rounds') ?? 3),
							maxTokens: Number(q.get('maxTokens') ?? 0)
						}
					);
				else if (r === 'guess-parity')
					// several rows of one set in one forward against a step a token
					results.guessParity = await v.guessParity(b, model, quant, log);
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
					results.profileDecode = await v.profileOnce(bk, () =>
						bk.arForwardBatch(tok, sets, 151852, 32769)
					);
					b.kvTrim(0, 0);
					results.profilePrefill = await v.profileOnce(bk, () =>
						bk.arForward(0, ids, 151852, 32769)
					);
					log(JSON.stringify(results.profileDecode));
					log(JSON.stringify(results.profilePrefill));
				} else if (r === 'profile-nar') {
					const T = narT[0];
					await b.loadAR(model, quant);
					await b.kvConfigure(1, Math.ceil(prefix / 256) * 256);
					await b.arForward(
						0,
						Int32Array.from({ length: prefix }, (_, i) => 1000 + i),
						151852,
						32769
					);
					await b.unloadAR();
					await b.loadNAR(model, quant);
					const x = new Float32Array(T * 64).map((_, i) => Math.sin(i));
					await b.narVelocity(x, T, prefix, 0, 0.5);
					results.profileNAR = await v.profileOnce(bk, () => bk.narVelocity(x, T, prefix, 0, 0.5));
					log(JSON.stringify(results.profileNAR));
				} else if (r === 'unload') {
					await b.unloadAR();
					await b.unloadNAR();
					await b.unloadVAE();
					await b.kvFree();
				}
				gaps.sort((a, c) => c - a);
				log(
					`   frames: ${gaps.length}, longest waits ${gaps
						.slice(0, 5)
						.map((x) => x.toFixed(0))
						.join(
							', '
						)} ms, 1 in 100 over ${(gaps[Math.floor(gaps.length / 100)] ?? 0).toFixed(0)} ms`
				);
				log(
					`   ${r}: ${((performance.now() - t0) / 1000).toFixed(1)} s, GPU now ${(b.gpu.bytes / 2 ** 20).toFixed(0)} MiB, peak ${(b.gpu.peak / 2 ** 20).toFixed(0)} MiB`
				);
			}
			results.peakGpuMB = Math.round(b.gpu.peak / 2 ** 20);
			status = 'done';
		} catch (e) {
			const msg = e instanceof Error ? `${e.message}\n${e.stack}` : String(e);
			log(`ERROR: ${msg}`);
			w.__wg.error = msg;
			status = 'error';
		} finally {
			await b?.dispose().catch(() => {});
		}
		w.__wg.done = true;
	});
</script>

<h1>webgpu-gguf validation</h1>
{#if !local}
	<p>
		This developer page runs only when the app is served from this machine (localhost): it starts
		model downloads and GPU work from its address.
	</p>
{/if}
<p>Status: {status}</p>
<pre>{lines.join('\n')}</pre>
