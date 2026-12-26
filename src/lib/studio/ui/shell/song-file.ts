// A song file (.yue2) on its way in: from the file dialog, or dropped on the page.

import { PROJECT_FILE_EXTENSION } from '../../store/file';
import { studio } from '../../state/studio.svelte';

let reading: AbortController | null = null;

export const isSongFile = (file: Pick<File, 'name'>): boolean =>
	file.name.toLowerCase().endsWith(PROJECT_FILE_EXTENSION);

/** Reads it and opens the song. What goes wrong is in studio.library.problem. */
export async function openSongFile(file: File): Promise<boolean> {
	reading?.abort();
	const mine = (reading = new AbortController());
	const done = await studio.library.importFile(file, mine.signal);
	if (reading === mine) reading = null;
	return done;
}

export const stopReading = () => reading?.abort();

/** The browser's file dialog: from a click or a key press only. */
export function chooseSongFile() {
	const input = document.createElement('input');
	input.type = 'file';
	input.accept = PROJECT_FILE_EXTENSION;
	input.onchange = () => {
		const file = input.files?.[0];
		if (file) void openSongFile(file);
	};
	input.click();
}
