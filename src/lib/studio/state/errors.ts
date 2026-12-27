// What went wrong, as a code the page has words for (texts.ts) and what the person can do about
// it. The parts below throw what they throw: told apart here, by class where they have one, and by
// their words where all there is is a message that crossed from a worker.

import { RemoteError } from '../../remote/client';
import { CancelledError } from '../../yue2/cancelled';
import { RecorderError } from '../audio/recorder';
import {
	ProjectFileError,
	ReadOnlyError,
	SoundMissingError,
	StorageFullError
} from '../store/errors';

export const ERROR_CODES = [
	// the GPU
	'no-webgpu',
	'gpu-lost',
	'gpu-memory',
	// the models' files
	'download',
	'download-refused',
	'download-damaged',
	// the server
	'server-down',
	'server-busy',
	'server-full',
	'server-lost',
	'server-no-model',
	'server-no-strong-tags',
	'server-refused',
	// the song
	'ended-early',
	'no-notes',
	// storage
	'storage-full',
	'no-storage',
	'storage-failed',
	'sound-missing',
	'project-gone',
	'project-busy',
	'read-only',
	// files that come in
	'not-audio',
	'not-midi',
	'empty-midi',
	'too-many-notes',
	'not-a-project',
	'file-damaged',
	'file-too-big',
	'sound-too-long',
	'file-newer',
	// the microphone and the speakers
	'mic-denied',
	'mic-missing',
	'mic-busy',
	'mic-unsupported',
	'mic-lost',
	'nothing-recorded',
	'no-sound',
	'unknown'
] as const;
export type ErrorCode = (typeof ERROR_CODES)[number];

/**
 * retry: the same again may work; settings: another choice there (the place, the model, the
 * splitter) may; free-space: delete something first; copy: keep the work as a project of its own.
 */
export type WayOut = 'retry' | 'settings' | 'free-space' | 'copy';

export interface StudioError {
	code: ErrorCode;
	ways: readonly WayOut[];
	/** The part's own words, in English: for a "details" fold, never as the message. */
	detail: string;
	/** The file it is about. */
	about?: string;
}

const WAYS: Record<ErrorCode, readonly WayOut[]> = {
	'no-webgpu': ['settings'],
	'gpu-lost': ['retry'],
	'gpu-memory': ['settings', 'retry'],
	download: ['retry'],
	'download-refused': ['retry'],
	'download-damaged': ['retry'],
	'server-down': ['retry', 'settings'],
	'server-busy': ['retry'],
	'server-full': ['retry', 'settings'],
	'server-lost': ['retry'],
	'server-no-model': ['settings'],
	'server-no-strong-tags': ['retry', 'settings'],
	'server-refused': ['settings'],
	'ended-early': ['retry'],
	'no-notes': [],
	'storage-full': ['free-space', 'retry'],
	'no-storage': [],
	'storage-failed': ['retry'],
	'sound-missing': [],
	'project-gone': [],
	'project-busy': ['retry'],
	'read-only': ['copy'],
	'not-audio': [],
	'not-midi': [],
	'empty-midi': [],
	'too-many-notes': [],
	'not-a-project': [],
	'file-damaged': [],
	'file-too-big': [],
	'sound-too-long': [],
	'file-newer': [],
	'mic-denied': ['retry'],
	'mic-missing': ['retry'],
	'mic-busy': ['retry'],
	'mic-unsupported': [],
	'mic-lost': ['retry'],
	'nothing-recorded': ['retry'],
	'no-sound': ['retry'],
	unknown: ['retry']
};

export const studioError = (code: ErrorCode, detail = ''): StudioError => ({
	code,
	ways: WAYS[code],
	detail
});

/** An error of the studio's own, thrown where the code is known. */
export class CodedError extends Error {
	constructor(
		readonly code: ErrorCode,
		detail = ''
	) {
		super(detail || code);
		this.name = 'CodedError';
	}
}

const REMOTE: Record<RemoteError['code'], ErrorCode> = {
	unreachable: 'server-down',
	lost: 'server-lost',
	'ip-busy': 'server-busy',
	'queue-full': 'server-full',
	'not-offered': 'server-no-model',
	'bad-request': 'server-refused',
	forbidden: 'server-refused',
	'not-found': 'server-lost',
	pow: 'server-lost'
};
const PROJECT_FILE: Record<ProjectFileError['reason'], ErrorCode> = {
	'not-a-project': 'not-a-project',
	damaged: 'file-damaged',
	'too-big': 'file-too-big',
	newer: 'file-newer'
};
const MICROPHONE: Record<RecorderError['problem'], ErrorCode> = {
	denied: 'mic-denied',
	missing: 'mic-missing',
	busy: 'mic-busy',
	unsupported: 'mic-unsupported',
	failed: 'mic-lost'
};

/** Words of messages that came out of a worker, the first that fits. */
const WORDS: [RegExp, ErrorCode][] = [
	// what WebKit says of its storage names a full memory only as an example
	[/unknown transient reason/i, 'storage-failed'],
	// a job's own end on a server (engine-host.ts, jobs.ts): its engine fell over, or its time was up
	[/^The server.s .* stopped unexpectedly/i, 'server-lost'],
	[/longer than this server allows/i, 'server-refused'],
	// a new server with an old Blood program (blood-host.ts)
	[/can.t make a style tag stronger/i, 'server-no-strong-tags'],
	[/device was lost|GPU stopped working|device lost/i, 'gpu-lost'],
	[/out of memory/i, 'gpu-memory'],
	[/WebGPU|no GPU adapter/i, 'no-webgpu'],
	[/stopped before the end|wrote no music/i, 'ended-early'],
	[/out of storage|QuotaExceeded|quota/i, 'storage-full'],
	[/no private file storage|OPFS/i, 'no-storage'],
	[/is damaged: it is not the file/i, 'download-damaged'],
	// the site that has the files answers, and doesn't give one out
	[/^HTTP \d+ /i, 'download-refused'],
	[/failed to fetch|networkerror|load failed|network error|Short read of/i, 'download'],
	// yue2/storage.ts
	[/stopped sending data|The download of .* is incomplete/i, 'download'],
	[/did not let the sound start|no Web Audio/i, 'no-sound']
];

/** null: it was cancelled, which is no error. */
export function asStudioError(e: unknown): StudioError | null {
	if (e instanceof CancelledError) return null;
	const detail = e instanceof Error ? e.message : String(e);
	return studioError(codeOf(e, detail), detail);
}

function codeOf(e: unknown, detail: string): ErrorCode {
	if (e instanceof CodedError) return e.code;
	if (e instanceof RemoteError) return REMOTE[e.code];
	if (e instanceof StorageFullError) return 'storage-full';
	if (e instanceof SoundMissingError) return 'sound-missing';
	if (e instanceof ProjectFileError) return PROJECT_FILE[e.reason];
	if (e instanceof RecorderError) return MICROPHONE[e.problem];
	if (e instanceof ReadOnlyError) {
		if (e.reason === 'gone') return 'project-gone';
		return e.reason === 'busy' ? 'project-busy' : 'read-only';
	}
	return WORDS.find(([words]) => words.test(detail))?.[1] ?? 'unknown';
}
