// The candidate's command line on top of the C++ programs: what the suite is tested with, and a way
// to run the reference by hand with the same arguments as the port.
//
//   bun blood/parity/reference-cli.ts probe lm|nar|vae ... | generate ...
//
// PARITY_CORRUPT=1 damages every output after the run, to prove that the suite notices.
// YUE2_TRACE_FILE=F runs the traced build and writes its dispatches to F.
// --fast-math turns ggml's tensor kernels off: other rounding, the same algorithm.

import { readFileSync, writeFileSync } from 'node:fs';
import { main, UserError } from './lib/config.ts';
import { parseArgv } from './lib/contract.ts';
import { outputsFor } from './lib/goldens.ts';
import { runReference } from './lib/reference.ts';

/** Changes one value past the middle of a file, by as little as it can. */
function corrupt(path: string) {
	const data = readFileSync(path);
	if (/\.(csv|abc)$/.test(path)) {
		const at = data.findIndex((b, i) => i >= data.length / 2 && b >= 0x30 && b <= 0x38);
		if (at < 0) throw new UserError(`nothing to corrupt in ${path}`);
		data[at]++;
	} else {
		data[Math.floor(data.length / 8) * 4] ^= 1;
	}
	writeFileSync(path, data);
}

await main(async () => {
	const invocation = parseArgv(process.argv.slice(2));
	const { ok, note } = await runReference(invocation, {
		echo: true,
		trace: process.env.YUE2_TRACE_FILE
	});
	if (!ok) {
		process.stderr.write(`${note ?? 'failed'}\n`);
		return 1;
	}
	if (process.env.PARITY_CORRUPT) outputsFor(invocation).forEach(({ path }) => corrupt(path));
	return 0;
});
