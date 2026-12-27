import { expect, it } from 'vitest';
import { RemoteError } from '../../remote/client';
import { CancelledError } from '../../yue2/cancelled';
import { RecorderError } from '../audio/recorder';
import {
	ProjectFileError,
	ReadOnlyError,
	SoundMissingError,
	StorageFullError
} from '../store/errors';
import { asStudioError, CodedError } from './errors';

it('is no error to have been stopped', () =>
	expect(asStudioError(new CancelledError())).toBe(null));

it.each([
	[new StorageFullError(), 'storage-full'],
	[new SoundMissingError('x'), 'sound-missing'],
	[new ReadOnlyError('busy'), 'project-busy'],
	[new ReadOnlyError('lost'), 'read-only'],
	[new ReadOnlyError('gone'), 'project-gone'],
	[new ProjectFileError('newer', ''), 'file-newer'],
	[new RecorderError('denied', ''), 'mic-denied'],
	[new RemoteError('', 'unreachable'), 'server-down'],
	[new RemoteError('', 'queue-full'), 'server-full'],
	[new CodedError('empty-midi'), 'empty-midi'],
	// what crosses from a worker is only its words
	[new Error('x The GPU device was lost; the engine restarts on the next run.'), 'gpu-lost'],
	[new Error('The GPU stopped working. Try again.'), 'gpu-lost'],
	[new Error('the GPU is out of memory (x)'), 'gpu-memory'],
	[new Error('The server’s Blood engine stopped unexpectedly (SIGKILL).'), 'server-lost'],
	[new Error('The server’s GPU process stopped unexpectedly (exit code 1).'), 'server-lost'],
	[new Error('The song took longer than this server allows.'), 'server-refused'],
	[
		// blood-host.ts, word for word
		new Error(
			'The Blood program of this server is older than the server and can’t make a style tag stronger. Build it again, or take the strength off the tags.'
		),
		'server-no-strong-tags'
	],
	[new Error('This browser has no WebGPU. Use a recent Chrome'), 'no-webgpu'],
	[new Error('The model stopped before the end of what was to be made. Try again.'), 'ended-early'],
	[new Error('HTTP 503 for https://x'), 'download-refused'],
	[new Error('a.onnx is damaged: it is not the file that was asked for.'), 'download-damaged'],
	[new Error('The download of https://x is incomplete.'), 'download'],
	[new TypeError('Network error: nothing came any more.'), 'download'],
	[new TypeError('Failed to fetch'), 'download'],
	[new Error('The browser did not let the sound start.'), 'no-sound'],
	[new Error('Oops'), 'unknown'],
	['a string', 'unknown']
])('knows %s as %s', (e, code) => {
	const known = asStudioError(e)!;
	expect(known.code).toBe(code);
	expect(known.detail).toBe(e instanceof Error ? e.message : e);
});
