// Making songs on the remote server (backend/), against a stand-in for it (page.route): the
// choice in the Model section, the queue, the run panel's banner and stages, the take, a
// cancellation and a refusal. The server itself has its own tests (backend/test, `bun test`).
import { expect, test, type Page, type Route } from '@playwright/test';
import { leadingZeroBits, powInput } from '../src/lib/remote/pow';
import type { JobBody, RemoteEvent, RemoteInfo } from '../src/lib/remote/protocol';
import { started } from './started';
import { createHash } from 'node:crypto';

const SERVER = 'http://127.0.0.1:8787';
const CORS = { 'Access-Control-Allow-Origin': '*' };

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
function silentWav(): Buffer {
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
	return b;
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

/**
 * The stand-in server. Every job waits in the queue (2 ahead) until `release()`: the first event
 * stream reports the place and ends, the page reconnects, and the second one (held until then)
 * reports the run.
 */
async function fakeServer(page: Page, postStatus = 201) {
	const posted: JobBody[] = [];
	const deleted: string[] = [];
	let release!: () => void;
	const released = new Promise<void>((r) => (release = r));
	const streams = new Map<string, number>();
	const wav = silentWav();
	await page.route(`${SERVER}/api/**`, async (route: Route) => {
		const req = route.request();
		const path = new URL(req.url()).pathname;
		if (req.method() === 'OPTIONS')
			return route.fulfill({
				status: 204,
				headers: {
					...CORS,
					'Access-Control-Allow-Methods': 'GET, POST, DELETE',
					'Access-Control-Allow-Headers': 'Content-Type'
				}
			});
		if (path === '/api/info') return route.fulfill({ json: INFO, headers: CORS });
		if (path === '/api/challenge')
			return route.fulfill({ json: { challenge: 'test.challenge', bits: 4 }, headers: CORS });
		if (path === '/api/jobs' && req.method() === 'POST') {
			const body = req.postDataJSON() as JobBody;
			posted.push(body);
			if (postStatus !== 201)
				return route.fulfill({
					status: postStatus,
					json: { error: 'You already have a song on this server.', code: 'ip-busy' },
					headers: CORS
				});
			return route.fulfill({
				status: 201,
				json: { id: `job-${posted.length}`, ahead: 2 },
				headers: CORS
			});
		}
		const m = path.match(/^\/api\/jobs\/([^/]+)(\/events|\/audio)?$/);
		if (m && req.method() === 'DELETE') {
			deleted.push(m[1]);
			return route.fulfill({ status: 204, headers: CORS });
		}
		if (m?.[2] === '/events') {
			const n = (streams.get(m[1]) ?? 0) + 1;
			streams.set(m[1], n);
			const headers = { ...CORS, 'Content-Type': 'text/event-stream' };
			if (n === 1)
				return route.fulfill({
					headers,
					body: `data: ${JSON.stringify({ type: 'queue', ahead: 2, waiting: 3 })}\n\n`
				});
			await released;
			return route.fulfill({ headers, body: sse(runEvents(wav.byteLength)) });
		}
		if (m?.[2] === '/audio')
			return route.fulfill({ headers: { ...CORS, 'Content-Type': 'audio/wav' }, body: wav });
		return route.fulfill({ status: 404, json: { error: 'no', code: 'not-found' }, headers: CORS });
	});
	return { posted, deleted, release };
}

/** A page whose site offers the stand-in server: it is the default, nothing to choose. */
async function chooseRemote(page: Page) {
	await page.goto(`/quick?remote=${encodeURIComponent(SERVER)}`);
	await started(page);
	const model = page.getByRole('region', { name: 'Model' });
	await expect(model.getByRole('radio', { name: 'Remote server' })).toBeChecked();
	return model;
}

test('a song made on the remote server, with its place in the queue', async ({ page }) => {
	const errors: string[] = [];
	page.on('pageerror', (e) => errors.push(e.message));
	const server = await fakeServer(page);
	const model = await chooseRemote(page);
	await expect(model.getByRole('radio', { name: 'Remote server' })).toBeChecked();
	// the remote server comes first, with a note on what it is
	await expect(model.getByRole('radio', { name: /^(Remote server|This device)$/ })).toHaveText([
		'Remote server',
		'This device'
	]);
	await expect(model.locator('.remote-note')).toContainText('Offered on a best-effort basis.');
	// the queue as a number; nothing about downloads (none happens here)
	await expect(model.locator('.hint.queue')).toHaveText(
		'Remote server queue: 2 waiting, one song being made'
	);
	await expect(model.locator('.foot')).toHaveCount(0);
	await expect(model).not.toContainText(/download/i);

	await page.getByRole('button', { name: 'Make the song' }).click();
	const panel = page.getByRole('region', { name: 'Progress' });
	await expect(panel).toContainText('On the remote server');
	await expect(panel).toContainText('2 songs ahead of yours');
	// the server's address is nowhere on the page
	await expect(page.locator('body')).not.toContainText(/127\.0\.0\.1|8787/);

	// what the page sent: the server's engine for the chosen model, and a proof of work
	expect(server.posted).toHaveLength(1);
	const body = server.posted[0];
	expect(body.kind).toBe('generate');
	expect(body.selection).toEqual({
		engine: 'webgpu-gguf',
		model: 'ftw-4.6b',
		weights: 'Q6_K',
		decoder: 'rs-x3-v1'
	});
	const hash = createHash('sha256').update(powInput('test.challenge', body.pow.nonce)).digest();
	expect(leadingZeroBits(hash)).toBeGreaterThanOrEqual(4);

	server.release();
	await expect(page.getByRole('heading', { name: 'Done' })).toBeVisible({ timeout: 30_000 });
	// the same chain of stages as a song made here
	await panel.getByText(/All 9 stages/).click();
	await expect(panel.locator('ol.stages li.done')).toHaveCount(9);
	const take = page.locator('article.take').first();
	await expect(take).toBeVisible();
	await expect(take.locator('.chip', { hasText: 'Remote server' })).toBeVisible();
	await expect(page.locator('body')).not.toContainText(/127\.0\.0\.1|8787/);
	// "This device", once picked, is remembered over the default
	await model.getByRole('radio', { name: 'This device' }).click();
	await page.reload();
	await started(page);
	await expect(
		page.getByRole('region', { name: 'Model' }).getByRole('radio', { name: 'This device' })
	).toBeChecked();
	expect(errors).toEqual([]);
});

test('cancelling a queued song stops it on the server', async ({ page }) => {
	const server = await fakeServer(page);
	await chooseRemote(page);
	await page.getByRole('button', { name: 'Make the song' }).click();
	const panel = page.getByRole('region', { name: 'Progress' });
	await expect(panel).toContainText('2 songs ahead of yours');
	await panel.getByRole('button', { name: 'Cancel' }).click();
	await expect(page.getByRole('heading', { name: 'Stopped' })).toBeVisible();
	await expect.poll(() => server.deleted).toEqual(['job-1']);
	server.release();
});

test('one song at a time per visitor: the refusal in plain words', async ({ page }) => {
	await fakeServer(page, 429);
	await chooseRemote(page);
	await page.getByRole('button', { name: 'Make the song' }).click();
	await expect(page.getByRole('heading', { name: 'Something went wrong' })).toBeVisible();
	await expect(page.getByRole('region', { name: 'Progress' })).toContainText(
		'You already have a song on the server.'
	);
});
