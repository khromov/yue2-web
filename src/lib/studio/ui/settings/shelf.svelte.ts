// The model files on this computer, as the Settings page shows them. Read when the page opens and
// again after a job or a deletion.

import { presentClient } from '../../../ui/engine-client';
import { knownFiles } from '../../../ui/first-run';
import { hubUrl, type HFFile } from '../../../yue2/models';
import { cacheKey, deleteCached, listCached, type CachedEntry } from '../../../yue2/storage';
import { studio } from '../../state/studio.svelte';
import { VOICE_IDS, voiceFiles } from '../../voice/catalog';
import { bestPresence, shelfFiles, type Presence, type ShelfFile } from './shelf';

export class Shelf {
	/** null: not read yet. */
	private entries = $state.raw<readonly CachedEntry[] | null>(null);
	/** Cache names by address; they never change. */
	private names = $state.raw<ReadonlyMap<string, string> | null>(null);
	deleting = $state(false);
	// eslint-disable-next-line svelte/prefer-svelte-reactivity -- made anew, never changed
	private readonly known = $derived(this.names && new Set(this.names.values()));

	/** Cache names of the voices' files. */
	private readonly voices = $derived(
		// eslint-disable-next-line svelte/prefer-svelte-reactivity -- made anew, never changed
		new Set(VOICE_IDS.flatMap(voiceFiles).map((f) => this.names?.get(hubUrl(f))))
	);

	readonly files: readonly ShelfFile[] | null = $derived(
		this.entries && shelfFiles(this.entries, this.known)
	);
	readonly bytes = $derived(this.files?.reduce((sum, f) => sum + f.size, 0) ?? 0);
	/** Nothing may go while something is read from it. */
	readonly locked = $derived(
		this.deleting || studio.queue.busy || studio.gpu !== null || studio.reader.loading
	);

	async look(): Promise<void> {
		// eslint-disable-next-line svelte/prefer-svelte-reactivity -- never changed
		this.names ??= new Map(
			await Promise.all(
				knownFiles().map(async (f): Promise<[string, string]> => {
					const url = hubUrl(f);
					return [url, await cacheKey(url)];
				})
			)
		);
		this.entries = await listCached().catch(() => []);
	}

	/** What is here of a model; sets of files that do the same are alternatives. null: not read yet. */
	of(...sets: readonly HFFile[][]): Presence | null {
		const { entries, names } = this;
		return entries && names && bestPresence(sets, entries, (f) => names.get(hubUrl(f)));
	}

	/** false: something is still there, as another tab has it in its hands. */
	async remove(names: readonly string[]): Promise<boolean> {
		if (this.locked || !names.length) return false;
		this.deleting = true;
		try {
			// a loaded model still reads its second half from the file
			await Promise.allSettled([studio.freeGpu(), presentClient()?.release()]);
			if (names.some((name) => this.voices.has(name))) studio.reader.forget();
			const done = await Promise.allSettled(names.map((name) => deleteCached(name)));
			await this.look();
			void studio.setup.lookForDownloads();
			return done.every((d) => d.status === 'fulfilled');
		} finally {
			this.deleting = false;
		}
	}
}
