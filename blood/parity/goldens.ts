// Makes the reference's outputs for the parity cases, or says which there are.
//
//   bun blood/parity/goldens.ts [--quick] [--only NAMES] [--force] [--list] [--prune]

import { existsSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { CASES, missingModels, select } from './lib/cases.ts';
import { CACHE, main } from './lib/config.ts';
import { golden, goldenDir } from './lib/goldens.ts';

await main(async () => {
	const { values } = parseArgs({
		options: {
			quick: { type: 'boolean' },
			only: { type: 'string' },
			force: { type: 'boolean' },
			list: { type: 'boolean' },
			prune: { type: 'boolean' }
		}
	});
	if (values.prune) {
		// Keeps what the cases of today would find; everything else can only be older.
		const wanted = new Set(CASES.filter((c) => !missingModels(c).length).map(goldenDir));
		const all = join(CACHE, 'goldens');
		const old = (existsSync(all) ? readdirSync(all) : []).filter((d) => !wanted.has(join(all, d)));
		for (const name of old) rmSync(join(all, name), { recursive: true });
		const runs = join(CACHE, 'runs');
		const failed = existsSync(runs) ? readdirSync(runs).length : 0;
		rmSync(runs, { recursive: true, force: true });
		console.log(`Removed ${old.length} old goldens and the outputs of ${failed} failed runs`);
		return 0;
	}
	let skipped = 0;
	for (const c of select(values)) {
		const missing = missingModels(c);
		if (missing.length) {
			skipped++;
			console.log(`skipped  ${c.name}: no ${missing.join(', ')}`);
		} else if (values.list) {
			const state = existsSync(goldenDir(c)) ? 'ready' : 'to make';
			console.log(
				`${state.padEnd(8)} ${c.name.padEnd(28)} ${c.quick ? 'quick' : 'full '}  ${c.why}`
			);
		} else {
			const g = await golden(c, { force: values.force });
			const how = g.fresh ? `made in ${(g.meta.wallMs / 1000).toFixed(1)} s` : 'ready';
			console.log(`${how.padEnd(16)} ${c.name}${g.meta.note ? `  (${g.meta.note})` : ''}`);
		}
	}
	if (skipped) console.log(`${skipped} cases skipped: their model files are missing`);
	return 0;
});
