// Making songs in the cloud, against a stand-in for its backend that connects to the site as the
// real one does (src/lib/remote/tunnel-client.ts): the site (`bun ./build`, its relay) and the
// page are the real ones. The Cloud choice in the Model section, greyed out while no backend is
// there, the queue, the run panel's banner and stages, the take, a cancellation and a refusal.
// The backend itself has its own tests (backend/test, `bun test`).
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { E2E_BACKEND_TOKEN } from '../playwright.config';
import { leadingZeroBits, powInput } from '../src/lib/remote/pow';
import type { JobBody, RemoteEvent, RemoteInfo } from '../src/lib/remote/protocol';
import { TunnelClient } from '../src/lib/remote/tunnel-client';
import { started } from './started';

const SITE = 'http://localhost:4175';

const INFO: RemoteInfo = {
	waiting: 2,
	running: true,
	maxQueue: 20,
	gpu: 'amd · rdna-3 · Test GPU',
	models: { 'ftw-4.6b': ['Q6_K'] },
	decoders: ['rs-x3-v1'],
	mock: false,
	maxDuration: 300,
	maxSteps: 100
};

/** Half a second of silence: 48 kHz stereo, 24-bit. */
function silentWav(): Uint8Array<ArrayBuffer> {
	const frames = 24000;
	const data = frames * 2 * 3;
	const b = Buffer.alloc(44 + data);
	b.write('RIFF', 0);
	b.writeUInt32LE(36 + data, 4);
	b.write('WAVEfmt ', 8);
	b.writeUInt32LE(16, 16);
	b.writeUInt16LE(1, 20);
	b.writeUInt16LE(2, 22);
	b.writeUInt32LE(48000, 24);
	b.writeUInt32LE(48000 * 6, 28);
	b.writeUInt16LE(6, 32);
	b.writeUInt16LE(24, 34);
	b.write('data', 36);
	b.writeUInt32LE(data, 40);
	return Uint8Array.from(b);
}

const sse = (events: RemoteEvent[], from = 1) =>
	events.map((e, i) => `id: ${from + i}\ndata: ${JSON.stringify(e)}\n\n`).join('');

const STAGES = [
	'engine',
	'tokenizer',
	'load-ar',
	'score',
	'music',
	'load-nar',
	'sound',
	'load-vae',
	'decode'
] as const;

function runEvents(wavBytes: number): RemoteEvent[] {
	const out: RemoteEvent[] = [{ type: 'start' }];
	for (const stage of STAGES) {
		out.push({ type: 'pipeline', event: { type: 'stage', stage, label: stage } });
		out.push({ type: 'pipeline', event: { type: 'progress', stage, done: 1, total: 1 } });
	}
	out.push({
		type: 'done',
		result: {
			kind: 'generate',
			result: {
				score: 'X:1\nM:4/4\nK:C\nCDEF|',
				abcIds: [1, 2, 3],
				tokens: Array.from({ length: 12 }, (_, i) => i),
				frames: 12,
				lmSeed: 7,
				seed: 8,
				truncated: false,
				timings: {},
				wavBytes
			}
		}
	});
	return out;
}

const eventStream = (body: ReadableStream<Uint8Array> | string) =>
	new Response(body, { headers: { 'Content-Type': 'text/event-stream' } });

let backend: TunnelClient | null = null;
test.afterEach(async () => {
	await backend?.stop();
	backend = null;
});

/**
 * The stand-in backend, connected to the site. Every job waits in the queue (2 ahead) until
 * `release()`: the first event stream reports the place and ends, the page reconnects, and the
 * second one (held until then) reports the run.
 */
async function fakeBackend(postStatus = 201) {
	const posted: JobBody[] = [];
	const deleted: string[] = [];
	/** Who the site said each request came from. */
	const clients = new Set<string | null>();
	let release!: () => void;
	const released = new Promise<void>((r) => (release = r));
	const streams = new Map<string, number>();
	const wav = silentWav();
	let hello!: (commit: string) => void;
	const commit = new Promise<string>((r) => (hello = r));
	backend = new TunnelClient({
		site: SITE,
		token: E2E_BACKEND_TOKEN,
		log: () => {},
		onHello: (h) => hello(h.commit),
		async handle(req, client) {
			clients.add(client);
			const path = new URL(req.url).pathname;
			if (path === '/api/info') return Response.json(INFO);
			if (path === '/api/challenge') return Response.json({ challenge: 'test.challenge', bits: 4 });
			if (path === '/api/jobs' && req.method === 'POST') {
				posted.push((await req.json()) as JobBody);
				if (postStatus !== 201)
					return Response.json(
						{ error: 'You already have a song in the cloud.', code: 'ip-busy' },
						{ status: postStatus }
					);
				return Response.json({ id: `job-${posted.length}`, ahead: 2 }, { status: 201 });
			}
			const m = path.match(/^\/api\/jobs\/([^/]+)(\/events|\/audio)?$/);
			if (m && req.method === 'DELETE') {
				deleted.push(m[1]);
				return new Response(null, { status: 204 });
			}
			if (m?.[2] === '/events') {
				const n = (streams.get(m[1]) ?? 0) + 1;
				streams.set(m[1], n);
				if (n === 1)
					return eventStream(
						`data: ${JSON.stringify({ type: 'queue', ahead: 2, waiting: 3 })}\n\n`
					);
				const enc = new TextEncoder();
				return eventStream(
					new ReadableStream({
						async start(c) {
							c.enqueue(enc.encode(': waiting\n\n'));
							await released;
							c.enqueue(enc.encode(sse(runEvents(wav.byteLength))));
							c.close();
						}
					})
				);
			}
			if (m?.[2] === '/audio')
				return new Response(wav, { headers: { 'Content-Type': 'audio/wav' } });
			return Response.json({ error: 'no', code: 'not-found' }, { status: 404 });
		}
	});
	backend.start();
	return { posted, deleted, clients, release, commit: await commit };
}

/** A page of the site, with the cloud online: it is the default, nothing to choose. */
async function openWithCloud(page: Page) {
	await page.goto('/');
	await started(page);
	const model = page.getByRole('region', { name: 'Model' });
	await expect(model.getByRole('radio', { name: 'Cloud' })).toBeChecked();
	return model;
}

test('a song made in the cloud, with its place in the queue', async ({ page }) => {
	const errors: string[] = [];
	page.on('pageerror', (e) => errors.push(e.message));
	const backend = await fakeBackend();
	// the site tells its backend the commit it was built from (the backend updates itself to it)
	expect(backend.commit).toBe(
		execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
	);
	const model = await openWithCloud(page);
	// the cloud comes first, with a note on what it is
	await expect(model.getByRole('radio', { name: /^(Cloud|This device)$/ })).toHaveText([
		'Cloud',
		'This device'
	]);
	await expect(model.locator('.remote-note')).toContainText('Offered on a best-effort basis.');
	// the queue as a number; nothing about downloads (none happens here)
	await expect(model.locator('.hint.queue')).toHaveText(
		'Cloud queue: 2 waiting, one song being made'
	);
	await expect(model.locator('.foot')).toHaveCount(0);
	await expect(model).not.toContainText(/download/i);

	await page.getByRole('button', { name: 'Make the song' }).click();
	const panel = page.getByRole('region', { name: 'Progress' });
	await expect(panel).toContainText('In the cloud');
	await expect(panel).toContainText('2 songs ahead of yours');

	// what the page sent: the cloud's engine for the chosen model, and a proof of work
	expect(backend.posted).toHaveLength(1);
	const body = backend.posted[0];
	expect(body.kind).toBe('generate');
	expect(body.selection).toEqual({
		engine: 'webgpu-gguf',
		model: 'ftw-4.6b',
		weights: 'Q6_K',
		decoder: 'rs-x3-v1'
	});
	const hash = createHash('sha256').update(powInput('test.challenge', body.pow.nonce)).digest();
	expect(leadingZeroBits(hash)).toBeGreaterThanOrEqual(4);
	// the page is on the site's own machine: the site said so (no one-song limit)
	expect([...backend.clients]).toEqual([null]);

	backend.release();
	await expect(page.getByRole('heading', { name: 'Done' })).toBeVisible({ timeout: 30_000 });
	// the same chain of stages as a song made here
	await panel.getByText(/All 9 stages/).click();
	await expect(panel.locator('ol.stages li.done')).toHaveCount(9);
	const take = page.locator('article.take').first();
	await expect(take).toBeVisible();
	await expect(take.locator('.chip', { hasText: 'Cloud' })).toBeVisible();
	// "This device", once picked, is remembered over the default
	await model.getByRole('radio', { name: 'This device' }).click();
	await page.reload();
	await started(page);
	await expect(
		page.getByRole('region', { name: 'Model' }).getByRole('radio', { name: 'This device' })
	).toBeChecked();
	expect(errors).toEqual([]);
});

test('the cloud is greyed out while no backend is connected, and offered once one is', async ({
	page
}) => {
	await page.goto('/');
	await started(page);
	const model = page.getByRole('region', { name: 'Model' });
	const cloud = model.getByRole('radio', { name: 'Cloud' });
	await expect(cloud).toBeDisabled();
	await expect(model.getByRole('radio', { name: 'This device' })).toBeChecked();
	await expect(model).toContainText(
		'The cloud is offline right now: songs are made on this device.'
	);
	// a backend connects: the page offers the cloud at once, the default again
	await fakeBackend();
	await expect(cloud).toBeEnabled();
	await expect(cloud).toBeChecked();
	await expect(model.locator('.hint.queue')).toHaveText(
		'Cloud queue: 2 waiting, one song being made'
	);
	// and it goes again
	await backend!.stop();
	await expect(cloud).toBeDisabled();
	await expect(model.getByRole('radio', { name: 'This device' })).toBeChecked();
});

test('cancelling a queued song stops it in the cloud', async ({ page }) => {
	const backend = await fakeBackend();
	await openWithCloud(page);
	await page.getByRole('button', { name: 'Make the song' }).click();
	const panel = page.getByRole('region', { name: 'Progress' });
	await expect(panel).toContainText('2 songs ahead of yours');
	await panel.getByRole('button', { name: 'Cancel' }).click();
	await expect(page.getByRole('heading', { name: 'Stopped' })).toBeVisible();
	await expect.poll(() => backend.deleted).toEqual(['job-1']);
	backend.release();
});

test('one song at a time per visitor: the refusal in plain words', async ({ page }) => {
	await fakeBackend(429);
	await openWithCloud(page);
	await page.getByRole('button', { name: 'Make the song' }).click();
	await expect(page.getByRole('heading', { name: 'Something went wrong' })).toBeVisible();
	await expect(page.getByRole('region', { name: 'Progress' })).toContainText(
		'You already have a song in the cloud.'
	);
});
