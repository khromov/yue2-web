// A stand-in GPU process for runner-host.test.ts: the IPC protocol of runner.ts, no GPU.
//   STUB_READY_MS   when to say it is ready (-1: never)
//   STUB_HANG_ONCE  a file: while it doesn't exist, the first job hangs (and creates it); then
//                   jobs answer, so a restarted process works again

import { existsSync, writeFileSync } from 'node:fs';
import type { FromRunner, ToRunner } from '../../src/runner-protocol';

const send = (msg: FromRunner) => process.send!(msg);
const readyMs = Number(process.env.STUB_READY_MS ?? 0);
const hangOnce = process.env.STUB_HANG_ONCE;

process.on('message', (msg: ToRunner) => {
	if (msg.type === 'cancel') {
		send({ type: 'error', id: msg.id, message: 'Cancelled.', aborted: true });
		return;
	}
	if (hangOnce && !existsSync(hangOnce)) {
		writeFileSync(hangOnce, '');
		return; // never answers
	}
	setTimeout(
		() =>
			send({
				type: 'result',
				id: msg.id,
				result: {
					kind: 'plan',
					plan: { score: 'X:1', abcIds: [], lmSeed: 1, truncated: false, attempts: 1, timings: {} }
				}
			}),
		20
	);
});
process.on('disconnect', () => process.exit(0));
if (readyMs >= 0) setTimeout(() => send({ type: 'ready', gpu: 'stub', cpu: false }), readyMs);
setInterval(() => {}, 1 << 30);
