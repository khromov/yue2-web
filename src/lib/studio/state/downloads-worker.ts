/// <reference lib="webworker" />
// Downloads the files a job needs into the browser's storage, one after the other. In a worker, as
// only there a file is written in place (yue2/storage.ts): one that is stopped, or whose page is
// closed, goes on from its last byte. A worker is for one download, and ends itself.

import { hubUrl, type HFFile } from '../../yue2/models';
import { bytesHere, checkRoomFor, openSource, type DownloadState } from '../../yue2/storage';
import type { SplitterFile } from '../separation/catalog';
import { readSplitterFile } from '../separation/file';

/** With the sum of its bytes it is checked as soon as it is here, and not when it is first used. */
export type WantedFile = HFFile | SplitterFile;

export type DownloadRequest = { type: 'download'; files: WantedFile[] } | { type: 'stop' };

export type DownloadResponse =
	/** Bytes of the file at this place in the list that are here. */
	| { type: 'progress'; file: number; done: number }
	| { type: 'state'; state: DownloadState }
	| { type: 'done' }
	| { type: 'error'; message: string };

const scope = self as unknown as DedicatedWorkerGlobalScope;
const stop = new AbortController();
const post = (msg: DownloadResponse) => scope.postMessage(msg);

/** Bytes of these that are still to come. */
async function toCome(files: readonly WantedFile[]): Promise<number> {
	const here = await Promise.all(files.map((f) => bytesHere(hubUrl(f), f.size)));
	return files.reduce((sum, f, i) => sum + f.size - here[i], 0);
}

async function download(files: readonly WantedFile[]) {
	let checked = false;
	for (const [i, file] of files.entries()) {
		const how = {
			signal: stop.signal,
			onProgress: (done: number) => post({ type: 'progress', file: i, done }),
			onState: (state: DownloadState) => post({ type: 'state', state }),
			// not before: what another tab is fetching has its room already
			onTurn: async () => {
				if (checked) return;
				checked = true;
				await checkRoomFor(await toCome(files.slice(i)));
			}
		};
		if ('sha256' in file) await readSplitterFile(file, how);
		else await openSource(hubUrl(file), { ...how, size: file.size });
		// another tab may have fetched it, which says nothing of it here
		post({ type: 'progress', file: i, done: file.size });
	}
}

scope.onmessage = async ({ data }: MessageEvent<DownloadRequest>) => {
	// what is written so far is closed in order before the worker ends
	if (data.type === 'stop') return stop.abort();
	try {
		await download(data.files);
		post({ type: 'done' });
	} catch (e) {
		post({ type: 'error', message: (e instanceof Error && e.message) || String(e) });
	} finally {
		scope.close();
	}
};
