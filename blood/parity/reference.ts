// The C++ reference: builds it, says what state it is in, and records what it dispatches.
//
//   bun blood/parity/reference.ts build [--traced] [--force]
//   bun blood/parity/reference.ts status
//   bun blood/parity/reference.ts trace FILE.trace probe nar --model ... (any command of the contract)

import { parseArgs } from 'node:util';
import { main, MODELS, UserError } from './lib/config.ts';
import { parseArgv } from './lib/contract.ts';
import { describe, machine } from './lib/machine.ts';
import {
	build,
	buildDir,
	buildProblem,
	builtAt,
	referenceCommit,
	runReference
} from './lib/reference.ts';
import { missingFiles } from './lib/config.ts';

const USAGE = `bun blood/parity/reference.ts build [--traced] [--force]
bun blood/parity/reference.ts status
bun blood/parity/reference.ts trace FILE.trace COMMAND ...   (a command of the contract: README.md)`;

await main(async () => {
	const [command, ...rest] = process.argv.slice(2);
	switch (command) {
		case 'build': {
			const { values } = parseArgs({
				args: rest,
				options: { traced: { type: 'boolean' }, force: { type: 'boolean' } }
			});
			const dir = await build({ traced: values.traced ?? false, force: values.force });
			console.log(`Ready: ${dir}`);
			return 0;
		}
		case 'status': {
			console.log(`Machine    ${describe(machine())}`);
			console.log(`Source     ${referenceCommit()}`);
			for (const traced of [false, true]) {
				const problem = buildProblem(traced);
				const state = problem ?? `${buildDir(traced)}, built ${builtAt(traced)}`;
				console.log(
					`${traced ? 'Traced    ' : 'Build     '} ${problem ? 'not ready: ' : ''}${state}`
				);
			}
			for (const model of Object.values(MODELS)) {
				const missing = missingFiles([model.backbone, model.vae]);
				const state = missing.length ? `missing: ${missing.join(', ')}` : 'found';
				console.log(`Model      ${model.title}: ${state}`);
			}
			return 0;
		}
		case 'trace': {
			const [file, ...argv] = rest;
			if (!file || !argv.length) throw new UserError(USAGE);
			const { ok, note } = await runReference(parseArgv(argv), { trace: file, echo: true });
			if (!ok) throw new UserError(`The traced run failed: ${note ?? ''}`);
			console.log(`Traced to ${file}: read it with bun blood/parity/trace.ts show ${file}`);
			return 0;
		}
		default:
			throw new UserError(USAGE);
	}
});
