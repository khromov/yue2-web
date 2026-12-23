// Bundles the server and the GPU process into dist/ (Bun.build). The app's shared code under
// ../src/lib is bundled in; `webgpu` (Dawn, a native addon that picks its binary at run time)
// stays a runtime dependency: run with node_modules installed (the Dockerfile does).

import { rm } from 'node:fs/promises';

await rm('dist', { recursive: true, force: true });
const result = await Bun.build({
	entrypoints: ['src/index.ts', 'src/runner.ts', 'src/selftest.ts', 'src/fetch-models.ts'],
	outdir: 'dist',
	root: 'src',
	target: 'bun',
	format: 'esm',
	splitting: true,
	sourcemap: 'linked',
	minify: { syntax: true, whitespace: true },
	external: ['webgpu']
});
if (!result.success) {
	for (const log of result.logs) console.error(log);
	process.exit(1);
}
for (const out of result.outputs)
	console.log(`${out.path.replace(process.cwd() + '/', '')}  ${(out.size / 1024).toFixed(0)} KiB`);
