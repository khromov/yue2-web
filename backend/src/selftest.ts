// Checks the app's engine on this machine's GPU through Dawn, without any model file: the
// device, fast mode's kernel self-test, every weight format and matmul path, attention, and the
// 256 chain's latent upscaler, each against the CPU. Run it on a new server (or after a driver update) before taking jobs:
//
//   bun run selftest                     (from backend/)
//   docker run --device /dev/dri … yue2-server bun dist/selftest.js
//
// Exit code 0 when everything matches.

import { descriptor as gguf } from '../../src/lib/engines/webgpu-gguf/descriptor';
import type { WebGpuGgufBackend } from '../../src/lib/engines/webgpu-gguf/engine';
import {
	validateAttention,
	validateFormats,
	validateUpscaler
} from '../../src/lib/engines/webgpu-gguf/validate';
import { config } from './config';
import { adapterName, installWebGpu, isSoftware } from './webgpu';

const gpu = installWebGpu(config.dawnFlags);
const adapter = await gpu.requestAdapter({ powerPreference: 'high-performance' });
if (!adapter) {
	console.error('No WebGPU adapter: is a GPU (Vulkan driver) visible to this process?');
	process.exit(1);
}
console.log(`adapter: ${adapterName(adapter)}`);
if (isSoftware(adapter)) console.warn('  (a CPU driver: no GPU is visible to this process)');

const b = (await gguf.create()) as WebGpuGgufBackend;
const t0 = performance.now();
const info = await b.init();
console.log(`device: ${info.adapter}; features ${info.features.join(', ')}`);

let failed = 0;
const check = (name: string, ok: boolean, detail: string) => {
	if (!ok) failed++;
	console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}: ${detail}`);
};

// Fast mode tests its kernels against the exact ones and turns off a family that disagrees: a
// family off is not a failure (the exact kernels run), but worth knowing
await b.setFastMode(true);
const broken = [...b.lm.fastBroken];
console.log(
	`fast kernels: ${broken.length ? `off for ${broken.join(', ')} (exact ones run)` : 'all on'}`
);

const quiet = () => {};
// the bars of tools/webgpu-gguf/webgpu-gguf.e2e.ts
for (const [k, m] of Object.entries(await validateFormats(b, quiet)))
	check(`format ${k}`, m.relRms < 1e-5, `rel. RMS ${m.relRms.toExponential(2)}`);
for (const [k, m] of Object.entries(await validateAttention(b, quiet)))
	check(`attention ${k}`, m.cos > 0.9999, `cos ${m.cos.toFixed(6)}`);
for (const [k, m] of Object.entries(await validateUpscaler(b, quiet)))
	check(`upscaler ${k}`, m.relRms < 1e-5, `rel. RMS ${m.relRms.toExponential(2)}`);

await b.dispose();
console.log(
	`${failed ? `${failed} check(s) failed` : 'all checks passed'} in ${((performance.now() - t0) / 1000).toFixed(1)} s`
);
process.exit(failed ? 1 : 0);
