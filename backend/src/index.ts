// The yue2 cloud backend: makes songs for the site's visitors with the app's own engine on this
// machine's GPU (runner.ts). It listens on no port: it connects to the site (SITE_URL), which
// hands it its visitors' requests through that connection (src/lib/remote/tunnel.ts) and relays
// the answers (api.ts). It keeps in step with the site's version (update.ts).

import { mkdir, readdir, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { TunnelClient } from '../../src/lib/remote/tunnel-client';
import { createApi } from './api';
import { config } from './config';
import { Jobs } from './jobs';
import { Pow } from './pow';
import { RunnerHost } from './runner-host';
import { RESTART_CODE, Updater, gitVersion } from './update';

const SWEEP_MS = 10_000;

// Songs of an earlier run are gone with its jobs (only files named as this backend names them)
await mkdir(config.resultsDir, { recursive: true });
for (const f of await readdir(config.resultsDir))
	if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.wav$/.test(f))
		await unlink(join(config.resultsDir, f)).catch(() => {});

const runnerPath = join(
	import.meta.dir,
	import.meta.path.endsWith('.ts') ? 'runner.ts' : 'runner.js'
);
const runner = new RunnerHost(runnerPath);
runner.start();
const jobs = new Jobs(runner, config);
const pow = new Pow(config.powSecret, config.powBits, config.powTtlMs);
setInterval(() => {
	jobs.sweep();
	pow.sweep();
}, SWEEP_MS);

const version = await gitVersion(import.meta.dir);
let stopping = false;
const short = (sha: string | undefined) => sha?.slice(0, 12) || 'unknown';

const updater = new Updater({
	version,
	enabled: config.autoUpdate,
	jobs,
	restart: () => void shutdown(RESTART_CODE)
});

const tunnel = new TunnelClient({
	site: config.siteUrl,
	token: config.backendToken,
	commit: version?.commit,
	handle: createApi({ config, jobs, pow, runner }),
	onHello: (hello) => {
		console.log(
			`cloud: connected to ${config.siteUrl} (site ${short(hello.commit)}, ` +
				`this backend ${short(version?.commit)})`
		);
		void updater.siteCommit(hello.commit);
	},
	onDisconnect: () => {
		if (!stopping) console.log(`cloud: disconnected from ${config.siteUrl}; connecting again`);
	}
});
tunnel.start();

console.log(
	`yue2 cloud backend for ${config.siteUrl} · models ${JSON.stringify(config.models)}` +
		` · decoders ${config.decoders.join(', ')} · queue ${config.maxQueue} · PoW ${config.powBits} bits` +
		` · ${version ? `commit ${short(version.commit)}` : 'not a git checkout'}` +
		` · auto-update ${config.autoUpdate ? 'on' : 'off'}`
);

async function shutdown(code: number) {
	if (stopping) return;
	stopping = true;
	runner.stop();
	await tunnel.stop();
	process.exit(code);
}

for (const sig of ['SIGINT', 'SIGTERM'] as const) process.on(sig, () => void shutdown(0));
