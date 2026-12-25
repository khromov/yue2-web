import { downloadZip } from 'client-zip';
import { expect, it } from 'vitest';
import { filesIn } from './zip-files';

const bytes = (n: number, seed: number) =>
	Uint8Array.from({ length: n }, (_, i) => (i * seed) & 255);

it('finds the files of a ZIP of ours where they are, whatever is in them', async () => {
	// one that has the mark of a header in it, and an empty one
	const tricky = new Uint8Array([1, 2, 0x50, 0x4b, 3, 4, 5]);
	const files = { 'Mix.wav': bytes(1000, 7), 'Ударні.wav': tricky, 'none.wav': bytes(0, 1) };
	const input = Object.entries({ ...files, 'Bass.wav': bytes(70_000, 3) }).map(([name, b]) => ({
		name,
		input: new Blob([b])
	}));
	const zip = await downloadZip(input).blob();
	const found = await filesIn(zip, 'audio/wav');
	expect([...found.keys()]).toEqual(input.map((f) => f.name));
	for (const { name, input: blob } of input) {
		const file = found.get(name)!;
		expect(file.type).toBe('audio/wav');
		expect(new Uint8Array(await file.arrayBuffer())).toEqual(
			new Uint8Array(await blob.arrayBuffer())
		);
	}
});
