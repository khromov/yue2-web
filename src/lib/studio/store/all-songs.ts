// Every song there is as one file: a ZIP with a project file for each.

import { cleanName } from '../audio/export';
import type { Project } from '../model';
import { packProject, PROJECT_FILE_EXTENSION, type PackedProject } from './file';
import { parseProject } from './parse';
import { storedProjects } from './projects';

export interface AllSongs {
	/** The ZIP: a .yue2 file for each song. */
	blob: Blob;
	songs: number;
	/** Names of songs that could not be read, or lack sounds: '' for one without a name. */
	damaged: string[];
}

export interface AllSongsOptions {
	/** What a song without a name is called. */
	untitled: string;
	/** Songs packed so far. */
	onProgress?: (done: number) => void;
	signal?: AbortSignal;
}

/** What it reads from, for the spec. */
export interface SongSources {
	projects: () => AsyncIterable<unknown>;
	pack: (p: Project) => Promise<PackedProject>;
}

/**
 * Every song there is in one ZIP, as each was last saved: save the open one first. The sounds are
 * read as the ZIP is written, one song after the other.
 */
export async function packAllSongs(
	{ untitled, onProgress, signal }: AllSongsOptions,
	{ projects, pack }: SongSources = { projects: storedProjects, pack: packProject }
): Promise<AllSongs> {
	const { makeZip } = await import('client-zip');
	const damaged: string[] = [];
	const taken = new Set<string>();
	let songs = 0;
	const nameFor = (p: Project) => {
		const name = cleanName(p.name || untitled) || 'Song';
		let file = name;
		// "Rain" and "rain" are one file on most systems
		for (let i = 2; taken.has(file.toLowerCase()); i++) file = `${name} ${i}`;
		taken.add(file.toLowerCase());
		return file + PROJECT_FILE_EXTENSION;
	};
	const files = async function* () {
		for await (const raw of projects()) {
			signal?.throwIfAborted();
			const project = parseProject(raw)?.project;
			if (!project) {
				damaged.push('');
				continue;
			}
			const packed = await pack(project);
			if (packed.missing.length) damaged.push(project.name);
			yield {
				name: nameFor(project),
				input: packed.stream(),
				lastModified: new Date(Math.max(project.modifiedAt, Date.UTC(1981, 0)))
			};
			songs++;
			onProgress?.(songs);
		}
	};
	const blob = await new Response(makeZip(files())).blob();
	return { blob, songs, damaged };
}
