// How much room the site takes, by what takes it, and whether the browser keeps it.

import { loadTakes } from '../../../ui/takes-db';
import { askToPersist, storageInfo, type StorageInfo } from '../../store/storage-info';

export class Room {
	/** null: not read yet, or this browser stores nothing. */
	info = $state.raw<StorageInfo | null>(null);
	/** The Quick song page's takes, which it keeps by itself. */
	quick = $state.raw({ takes: 0, bytes: 0 });
	/** It was asked to keep everything, and said no. */
	refused = $state(false);

	/** Sounds and what sections are made again from. */
	readonly songs = $derived(this.info ? this.info.studio.sounds + this.info.studio.latents : 0);
	readonly stretched = $derived(this.info?.studio.fitted ?? 0);

	async look(): Promise<void> {
		const [info, takes] = await Promise.all([storageInfo().catch(() => null), loadTakes()]);
		this.info = info;
		this.quick = {
			takes: takes.length,
			bytes: takes.reduce((sum, take) => sum + (take.wav?.size ?? 0), 0)
		};
	}

	/** Firefox answers once the person does. */
	async keep(): Promise<void> {
		const kept = await askToPersist();
		this.refused = !kept;
		if (kept && this.info) this.info = { ...this.info, persistent: true };
	}
}
