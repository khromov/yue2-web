// The server is written in Blood (backend/) and can't import the page's lists: these hold its copies to them.

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { descriptor } from '../engines/webgpu-gguf/descriptor';
import { NATIVE_SPLITTERS, NATIVE_STEMS } from '../studio/separation/native';
import { GGUF, GGUF_DECODERS, type HFFile } from '../yue2/models';
import { SERVER_META } from './client';

// a checkout on Windows may have its line endings
const read = (name: string) =>
	readFileSync(`backend/src/${name}.blood`, 'utf8').replaceAll('\r\n', '\n');

const file = ({ repo, revision, path, size }: HFFile) =>
	`ModelFile { repo: "${repo}", revision: "${revision}", path: "${path}", size: ${size} }`;
const named = (model: string, id: string, f: HFFile) =>
	`Named { model: "${model}", id: "${id}", file: ${file(f)} }`;
/** An engine's options, its default first. */
const defaultFirst = (all: readonly { id: string; default?: boolean }[]) =>
	[...all].sort((a, b) => Number(!!b.default) - Number(!!a.default)).map((o) => o.id);

describe('the server’s copies of the page’s lists', () => {
	const catalog = read('catalog');
	const listed = (from: string) =>
		catalog
			.split(`pub fn ${from}()`)[1]
			.split('\n}\n')[0]
			.match(/Named \{.*\} \}/g);

	it('has every weight file, a model’s default first', () => {
		const want = Object.entries(descriptor.models).flatMap(([model, all]) =>
			defaultFirst(all ?? []).map((id) =>
				named(model, id, (GGUF as Record<string, Record<string, HFFile>>)[model][id])
			)
		);
		expect(listed('all_weights')).toEqual(want);
	});

	it('has every decoder, the default first', () => {
		const want = defaultFirst(descriptor.decoders).map((id) =>
			named('', id, GGUF_DECODERS[id as keyof typeof GGUF_DECODERS])
		);
		expect(listed('all_decoders')).toEqual(want);
	});

	it('has the splitter and its stems', () => {
		const [[id, splitter], ...more] = Object.entries(NATIVE_SPLITTERS);
		expect(more).toEqual([]);
		expect(catalog).toContain(`SPLITTER: str = "${id}"`);
		expect(catalog).toContain(`\n    ${file(splitter)}\n`);
		const stems = NATIVE_STEMS.map((s) => `"${s}"`).join(', ');
		expect(catalog).toContain(`STEMS: [str; ${NATIVE_STEMS.length}] = [${stems}]`);
	});

	it('marks its pages with the name that the client looks for', () => {
		expect(read('site')).toContain(`<meta name=\\"${SERVER_META}\\" content=\\"here\\" />`);
	});
});
