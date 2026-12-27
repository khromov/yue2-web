// The server checks a job by the page's own rules (validateRequest, validateMusicJob, validateRenderJob), written again in Blood
// (backend/src/request.blood). Both are held to the same answers here: a rule that changes on one side only shows.

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { validateMusicJob, validateRenderJob } from '../yue2/edit-request';
import type { MusicJob, RenderJob } from '../yue2/edit-types';
import { validateRequest, type GenerateRequest } from '../yue2/request';
import { unpackWindow } from './codec';
import type { RemoteWindow } from './protocol';

interface Case {
	name: string;
	body: string;
	error?: string;
}
const cases = JSON.parse(readFileSync('backend/src/goldens/jobs.json', 'utf8')) as Case[];

/** What a server says before these rules are asked: about a field's type, itself, or its limits. */
const ITS_OWN =
	/^“\w+” (must|is longer)|^The body must|^This server|^A token budget|^No score is written|kept frames leave no room/;

describe('the rules that the server has too', () => {
	const checked = cases.filter((c) => !c.error || !ITS_OWN.test(c.error));

	it('has cases of most of them', () => {
		expect(checked.length).toBeGreaterThan(120);
		expect(new Set(checked.map((c) => c.error)).size).toBeGreaterThan(25);
	});

	it.each(checked.map((c) => [c.name, c] as const))('%s', (_, { body, error }) => {
		const job = JSON.parse(body) as { kind: string; request: GenerateRequest; tokens: number[] };
		const { window } = job as unknown as { window?: RemoteWindow };
		const known = window && unpackWindow(window, job.tokens.length);
		// as a server takes a job: what is null isn't there, and tokens come beside the request
		const given = Object.fromEntries(Object.entries(job).filter(([, v]) => v !== null));
		const request = { ...job.request, semanticTokens: job.request.semanticTokens ?? undefined };
		const problem =
			job.kind === 'music'
				? validateMusicJob({ ...given, request } as unknown as MusicJob)
				: job.kind === 'render'
					? validateRenderJob({
							...given,
							request,
							window: known ?? undefined
						} as unknown as RenderJob)
					: validateRequest(request);
		// a server speaks of what it reads as it finds it: lone halves of a character are not text to it
		expect(problem?.toWellFormed() ?? undefined).toBe(error);
	});
});
