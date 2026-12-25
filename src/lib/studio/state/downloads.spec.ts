import { describe, expect, it } from 'vitest';
import { runFiles } from '../../ui/first-run';
import { hubUrl } from '../../yue2/models';
import type { Selection } from '../../yue2/pipeline';
import { SPLITTERS, splitterFile } from '../separation/catalog';
import { missingFiles } from './downloads';

const selection: Selection = {
	engine: 'webgpu-gguf',
	model: 'ftw-4.6b',
	weights: 'Q6_K',
	decoder: 'rs-x3-v2'
};
const splitter = 'bs-roformer-sw';
const music = runFiles(selection).reduce((sum, f) => sum + f.size, 0);
const split = splitterFile(SPLITTERS[splitter], true).size;

describe('what is still to be downloaded', () => {
	it('is every file on a first visit, and nothing once all are here', async () => {
		const none = await missingFiles('browser', selection, splitter, true, async () => 0);
		expect(none).toEqual({ music, splitter: split, total: music + split });
		const all = await missingFiles('browser', selection, splitter, true, async (_, size) => size);
		expect(all).toEqual({ music: 0, splitter: 0, total: 0 });
	});

	it('leaves out what a stopped download has brought already', async () => {
		const model = runFiles(selection).reduce((a, b) => (b.size > a.size ? b : a));
		const here = async (url: string) => (url === hubUrl(model) ? 1e9 : 0);
		const found = await missingFiles('browser', selection, splitter, true, here);
		expect(found?.music).toBe(music - 1e9);
	});

	it('is only the splitter where a server makes the music', async () => {
		const found = await missingFiles('server', selection, splitter, true, async () => 0);
		expect(found).toEqual({ music: 0, splitter: split, total: split });
	});

	it('is not known where the browser can’t look', async () => {
		const blocked = () => Promise.reject(new Error('blocked'));
		expect(await missingFiles('browser', selection, null, true, blocked)).toBeNull();
	});
});
