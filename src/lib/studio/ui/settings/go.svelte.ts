// The way to a group of the Settings page from anywhere: `openSettings('storage')` is what "Make
// room" does, `openSettings(groupFor('gpu-memory'))` leads to the models.

import type { ErrorCode } from '../../state/errors';
import type { Refusal } from '../../state/orders';
import { studio } from '../../state/studio.svelte';
import type { GroupId } from './finder.svelte';

class Asked {
	/** The group somebody wants to see; the page takes it when it is there. */
	group = $state<GroupId | null>(null);

	take(): GroupId | null {
		const { group } = this;
		this.group = null;
		return group;
	}
}

export const asked = new Asked();

export function openSettings(group: GroupId | null = null) {
	asked.group = group;
	studio.view.setTab('settings');
}

/** Where another choice helps against what went wrong; null: no one group. */
export function groupFor(code: ErrorCode | Refusal | null | undefined): GroupId | null {
	if (code === 'gpu-memory') return 'model';
	return code?.startsWith('server-') || code === 'no-webgpu' ? 'place' : null;
}
