// Runs the backend (index.ts) and runs it again: at once when it stopped to update itself (exit
// code RESTART_CODE, update.ts), after a growing wait when it crashed. `bun run server` and
// `bun run start` run this. Kept small: an update doesn't reach this process (it runs the code it
// started with), only the backend it starts.
//
// SIGINT and SIGTERM go to the backend, and this process ends with it.

import { join } from 'node:path';
import { RESTART_CODE } from './update';

const entry = join(import.meta.dir, import.meta.path.endsWith('.ts') ? 'index.ts' : 'index.js');
/** A backend that ran this long before it crashed is started again at once. */
const STABLE_MS = 60_000;
const MAX_WAIT_MS = 60_000;

let child: Bun.Subprocess | null = null;
let stopping = false;
let wait = 1000;

for (const sig of ['SIGINT', 'SIGTERM'] as const) {
	process.on(sig, () => {
		stopping = true;
		if (child) child.kill(sig);
		else process.exit(0);
	});
}

for (;;) {
	const started = Date.now();
	child = Bun.spawn([process.execPath, entry], { stdio: ['inherit', 'inherit', 'inherit'] });
	const code = await child.exited;
	child = null;
	if (stopping) process.exit(code);
	if (code === RESTART_CODE) {
		console.log('supervisor: starting the updated backend');
		wait = 1000;
		continue;
	}
	wait = Date.now() - started > STABLE_MS ? 1000 : Math.min(wait * 2, MAX_WAIT_MS);
	console.error(
		`supervisor: the backend stopped (exit code ${code}); starting it in ${wait / 1000} s`
	);
	await Bun.sleep(wait);
}
