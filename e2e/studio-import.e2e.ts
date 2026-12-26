// What files bring that is out of the ordinary: a sound over several sections, tried in the song as a
// whole and cut only when it is done, and more notes than a page can take at once.
import { expect, test } from '@playwright/test';
import { downloadZip } from 'client-zip';
import { clicks, drop, errorsOf, goTo, openStudio } from './studio';

test('a long file is heard whole and can still be left in one piece', async ({ page }) => {
	const errors = errorsOf(page);
	await openStudio(page);
	await goTo(page, 'Stems');
	await drop(page.getByRole('tabpanel'), { name: 'my bass.wav', buffer: clicks(40) });
	const fit = page.getByRole('dialog', { name: 'Fit the file to the song' });
	const cut = fit.getByRole('checkbox', { name: /^Cut it where sections begin/ });
	await expect(cut).toBeChecked();
	await fit.getByRole('button', { name: 'Hear it in the song' }).click();
	await expect(fit.getByRole('button', { name: 'Stop' })).toBeVisible();
	// it still lies over several sections, so the question stands
	await cut.uncheck();
	await fit.getByRole('button', { name: 'Done' }).click();
	const clips = page.getByRole('button', { name: /^my bass.* take 1 of 1/ });
	await expect(clips).toHaveCount(1);

	// and cut once that is what was chosen
	await clips.click();
	await page.getByRole('button', { name: 'Tempo and key…' }).click();
	await fit.getByRole('button', { name: 'Hear it in the song' }).click();
	await expect(cut).toBeChecked();
	await fit.getByRole('button', { name: 'Done' }).click();
	await expect(clips).not.toHaveCount(1);
	expect(errors).toEqual([]);
});

/** A MIDI file of one track: sixteen notes a beat, on forty keys, none of them let go. */
function manyNotes(count: number): Buffer {
	const events = Array.from({ length: count }, (_, i) => [6, 0x90, 40 + (i % 40), 64]);
	const data = Buffer.from([...events.flat(), 0, 0xff, 0x2f, 0]);
	const head = Buffer.from('MThd\0\0\0\x06\0\0\0\x01\0\x60MTrk\0\0\0\0', 'latin1');
	head.writeUInt32BE(data.length, 18);
	return Buffer.concat([head, data]);
}

// Only a browser shows these: Chromium ends a page over a call with some 120,000 arguments, where
// Bun, which runs the unit tests, takes many more
test('as many notes as a MIDI file may have can be brought in, and more are refused', async ({
	page
}) => {
	test.setTimeout(90_000);
	const errors = errorsOf(page);
	await openStudio(page);
	await goTo(page, 'Stems');
	const panel = page.getByRole('tabpanel');
	const dialog = page.getByRole('dialog', { name: 'Bring in a MIDI file' });
	await drop(panel, { name: 'too many.mid', buffer: manyNotes(130_000) });
	await expect(page.getByRole('alert').getByText(/^too many\.mid: /)).toBeVisible();
	await expect(dialog).toHaveCount(0);

	await drop(panel, { name: 'many.mid', buffer: manyNotes(100_000) });
	await dialog.getByRole('button', { name: 'Bring it in' }).click();
	await expect(dialog).toHaveCount(0);
	for (const tab of ['Record', 'Export', 'Stems'] as const) await goTo(page, tab);
	expect(errors).toEqual([]);
});

test('a song file with a great many notes in one take is drawn', async ({ page }) => {
	test.setTimeout(90_000);
	const errors = errorsOf(page);
	const count = 130_000;
	const beats = 64;
	const notes = Array.from({ length: count }, (_, i) => ({
		start: +((i * beats) / count).toFixed(4),
		length: 0.1,
		pitch: 40 + (i % 40),
		velocity: 0.5
	}));
	const take = {
		id: 'take',
		origin: { type: 'midi', name: 'dense.mid', instrument: 'piano' },
		assetId: null,
		notes
	};
	const clip = { id: 'clip', start: 0, length: beats, takes: [take], active: 'take' };
	const song = {
		version: 1,
		name: 'Dense',
		sections: [],
		songs: [],
		tracks: [{ id: 'track', name: 'Too much', kind: 'other', clips: [clip] }]
	};
	const zip = await downloadZip([{ name: 'project.json', input: JSON.stringify(song) }]).blob();
	await openStudio(page);
	await drop(page.getByRole('tabpanel'), {
		name: 'Dense.yue2',
		buffer: Buffer.from(await zip.arrayBuffer())
	});
	await expect(page.getByRole('textbox', { name: 'Name of the song' })).toHaveValue('Dense');
	await goTo(page, 'Stems');
	await expect(page.getByRole('button', { name: /^Too much/ }).first()).toBeVisible();
	await goTo(page, 'Export');
	expect(errors).toEqual([]);
});
