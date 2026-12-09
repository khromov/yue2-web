// The site's own settings, read when the server starts (`bun ./build`). adapter-bun reads its own
// (PORT, ORIGIN, ADDRESS_HEADER, …): see its documentation and the Dockerfile.
import { defineEnvVars } from '@sveltejs/kit/env';

const optional = (value: string | undefined) => value?.trim() || undefined;

export const variables = defineEnvVars({
	BACKEND_TOKEN: {
		description:
			'The key the cloud backend (backend/) connects with: a long random string, the same on both. ' +
			'Unset: no backend may connect (the cloud stays offline), except in `vite dev`, where it is "local".',
		schema: optional
	},
	ADDRESS_HEADER: {
		description:
			'adapter-bun’s: the header holding the visitor’s address behind a reverse proxy. Set, a ' +
			'visitor it reports on this machine counts as local (no one-song limit).',
		schema: optional
	}
});
