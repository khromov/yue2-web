// A job that failed is told of at the bottom of the page. Where the page shows it itself, with what to
// do about it, that message would only say it twice and cover the page.

import { untrack } from 'svelte';
import type { StudioJob } from '../../state/queue.svelte';
import { toasts } from '../kit/toast-list.svelte';

/** Call it while a component is being made that shows the failed job, if there is one. */
export function toldHere(failed: () => Pick<StudioJob, 'id'> | null | undefined): void {
	$effect(() => {
		const { id } = failed() ?? {};
		const told = id && toasts.items.find((x) => x.key === id);
		if (told) untrack(() => toasts.dismiss(told.id));
	});
}
