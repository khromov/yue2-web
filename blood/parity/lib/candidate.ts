// The program under test.

import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { DEFAULT_CANDIDATE, PARITY, ROOT, UserError } from './config.ts';

export interface Candidate {
	name: string;
	command: string[];
	env: NodeJS.ProcessEnv;
}

/** Where candidates are started: the port looks for its shaders from here. */
export const CANDIDATE_CWD = join(ROOT, 'blood');

const adapter = [process.execPath, join(PARITY, 'reference-cli.ts')];

/**
 * A command line, split at spaces, or one of two names: `reference` is the C++ engine behind the
 * same contract, `corrupted` is that with one value changed in every output.
 */
export function candidate(given: string | undefined): Candidate {
	if (given === 'reference') return { name: given, command: adapter, env: process.env };
	if (given === 'corrupted') {
		return { name: given, command: adapter, env: { ...process.env, PARITY_CORRUPT: '1' } };
	}
	const command = (given ?? DEFAULT_CANDIDATE).split(' ').filter(Boolean);
	// A path is meant from where the user is, not from where the program will be started.
	if (command[0].includes('/')) command[0] = resolve(command[0]);
	if (command[0].includes('/') && !existsSync(command[0])) {
		throw new UserError(
			`There is no ${command[0]}. Build the port there, or say where it is: --candidate "path/to/yue2"`
		);
	}
	// the port and nothing else: where its self-test fails it would leave the work to the C++ engine, which is the reference
	return { name: command.join(' '), command, env: { YUE2_ENGINE: 'own', ...process.env } };
}
