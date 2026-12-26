// What the studio's tests share: opening it, making a song in it, going from tab to tab, and files
// to bring in. All of it on the stand-ins of ?mock: no GPU and no models.
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, type Locator, type Page } from '@playwright/test';
import { started } from './started';

export type Tab = 'Song' | 'Stems' | 'Record' | 'Levels' | 'Export' | 'Settings';

/** Everything that went wrong on the page while the test ran: expect it to be empty at the end. */
export function errorsOf(page: Page): string[] {
	const errors: string[] = [];
	page.on('pageerror', (e) => errors.push(e.message));
	page.on('console', (m) => {
		// Firefox has opinions about a table in a font
		if (m.type() === 'error' && !m.text().includes('downloadable font')) errors.push(m.text());
	});
	return errors;
}

/**
 * As a visitor who has seen the introduction: it covers the studio at a first visit
 * (studio-intro.e2e.ts). Before the page is opened.
 */
export const pastIntro = (page: Page) =>
	page.addInitScript(() => localStorage.setItem('yue2.studio.intro', '1'));

export async function openStudio(page: Page, url = './?mock') {
	await pastIntro(page);
	await page.goto(url);
	await started(page);
	await expect(page.getByRole('listbox', { name: 'Sections of the song' })).toBeVisible();
}

export async function goTo(page: Page, tab: Tab) {
	await page.getByRole('tab', { name: tab, exact: true }).click();
	await expect(page.getByRole('tabpanel', { name: tab })).toBeVisible();
}

/** The strip above every tab: a section of the song. */
export const inStrip = (page: Page, name: string | RegExp): Locator =>
	page.getByRole('listbox', { name: 'Sections of the song' }).getByRole('option', { name });

/** The key that begins at the top right and says what is being made: idle again, all is made. */
export async function allMade(page: Page) {
	await expect(page.getByRole('button', { name: 'Nothing is being made' })).toBeVisible({
		timeout: 90_000
	});
}

/** From the Song tab: the whole band, split into stems. */
export async function makeSong(page: Page) {
	await page.getByRole('button', { name: 'Make the song' }).click();
	await expect(page.getByText('The song is ready.')).toBeVisible({ timeout: 90_000 });
	await allMade(page);
}

/** Until the song on the page is the one in storage. */
export const saved = (page: Page) =>
	expect(page.getByRole('banner').getByText('Saved', { exact: true })).toBeVisible();

// ------------------------------------------------------------------------------------ files

const RATE = 44100;

/** A mono 16-bit WAV of `seconds`, each sample from its time. */
export function wavOf(seconds: number, sample: (t: number) => number): Buffer {
	const n = Math.round(seconds * RATE);
	const out = Buffer.alloc(44 + 2 * n);
	out.write('RIFF', 0);
	out.writeUInt32LE(36 + 2 * n, 4);
	out.write('WAVEfmt ', 8);
	out.writeUInt32LE(16, 16);
	out.writeUInt16LE(1, 20);
	out.writeUInt16LE(1, 22);
	out.writeUInt32LE(RATE, 24);
	out.writeUInt32LE(2 * RATE, 28);
	out.writeUInt16LE(2, 32);
	out.writeUInt16LE(16, 34);
	out.write('data', 36);
	out.writeUInt32LE(2 * n, 40);
	for (let i = 0; i < n; i++)
		out.writeInt16LE(Math.round(32767 * Math.max(-1, Math.min(1, sample(i / RATE)))), 44 + 2 * i);
	return out;
}

/** A click on every beat of 100 a minute. */
export const clicks = (seconds = 9.6): Buffer =>
	wavOf(seconds, (t) => {
		const at = t % 0.6;
		return 0.6 * Math.exp(-30 * at) * Math.sin(2 * Math.PI * 880 * at);
	});

/** Somebody humming: a note of a scale each half second, with a breath after it. */
const hummed = (): Buffer =>
	wavOf(8, (t) => {
		const step = Math.floor(t / 0.5);
		const at = t % 0.5;
		const pitch = 220 * 2 ** ([0, 2, 3, 5, 7, 5, 3, 2][step % 8] / 12);
		return at < 0.42 ? 0.35 * Math.sin(2 * Math.PI * pitch * at) * Math.min(1, at * 50) : 0;
	});

/**
 * Chromium's launch flags for a microphone somebody hums into, allowed without a question. It is
 * read from a file of its own: put them into `test.use({ launchOptions: { args: humming() } })`.
 */
export function humming(): string[] {
	const file = join(mkdtempSync(join(tmpdir(), 'yue2-e2e-')), 'hum.wav');
	writeFileSync(file, hummed());
	return [
		'--use-fake-ui-for-media-stream',
		'--use-fake-device-for-media-stream',
		`--use-file-for-fake-audio-capture=${file}`
	];
}

/** A MIDI file at 120 a minute of a tune and a bass, a note a beat. */
export function midiFile(): Buffer {
	const text = (type: number, words: string) => [
		0,
		0xff,
		type,
		words.length,
		...Buffer.from(words)
	];
	const track = (events: number[]) => {
		const data = [...events, 0, 0xff, 0x2f, 0];
		const head = Buffer.alloc(8);
		head.write('MTrk', 0);
		head.writeUInt32BE(data.length, 4);
		return Buffer.concat([head, Buffer.from(data)]);
	};
	const notes = (channel: number, pitches: number[]) =>
		pitches.flatMap((p) => [0, 0x90 | channel, p, 90, 96, 0x80 | channel, p, 0]);
	const head = Buffer.alloc(14);
	head.write('MThd', 0);
	head.writeUInt32BE(6, 4);
	head.writeUInt16BE(1, 8);
	head.writeUInt16BE(3, 10);
	head.writeUInt16BE(96, 12);
	return Buffer.concat([
		head,
		track([0, 0xff, 0x51, 3, 0x07, 0xa1, 0x20]),
		track([...text(3, 'Melody'), 0, 0xc0, 80, ...notes(0, [72, 74, 76, 77, 76, 74, 72, 71])]),
		track([...text(3, 'Low end'), 0, 0xc1, 33, ...notes(1, [45, 45, 41, 41, 48, 48, 43, 43])])
	]);
}

/** Presses `open` and gives the file dialog it leads to these files. */
export async function pick(
	page: Page,
	open: () => Promise<unknown>,
	...files: { name: string; buffer: Buffer }[]
) {
	const [chooser] = await Promise.all([page.waitForEvent('filechooser'), open()]);
	await chooser.setFiles(files.map((f) => ({ ...f, mimeType: '' })));
}

/** Files dropped onto something, as the browser hands them over. */
export async function drop(target: Locator, ...files: { name: string; buffer: Buffer }[]) {
	const data = await target.page().evaluateHandle(
		(all) => {
			const transfer = new DataTransfer();
			for (const { name, bytes } of all)
				transfer.items.add(new File([Uint8Array.from(atob(bytes), (c) => c.charCodeAt(0))], name));
			return transfer;
		},
		files.map(({ name, buffer }) => ({ name, bytes: buffer.toString('base64') }))
	);
	for (const type of ['dragenter', 'dragover', 'drop'])
		await target.dispatchEvent(type, { dataTransfer: data });
}
