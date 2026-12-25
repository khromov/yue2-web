// A song goes for good: the one thing in the studio that can't be undone, so it is asked for first,
// the same way everywhere.

import { commonTexts } from '../../i18n/common';
import { shellTexts } from '../../i18n/shell';
import { studio } from '../../state/studio.svelte';
import { asking } from './ask.svelte';
import { songName } from './names';

/** false: it stays, as the person thought better of it or `library.problem` says why. */
export async function deleteSong({ id, name }: { id: string; name: string }): Promise<boolean> {
	const { t } = shellTexts;
	const yes = await asking.ask({
		title: t('songs.delete', { name: songName({ name }) }),
		text: t('songs.sureText'),
		yes: commonTexts.t('delete'),
		no: t('songs.keep')
	});
	if (!yes || !(await studio.library.remove(id))) return false;
	// its sounds go at once: the room may be why
	await studio.sweep();
	return true;
}
