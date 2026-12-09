// The commit the site was built from, shown in the footer so that a new deployment can be told
// from the last one. vite.config.ts resolves it once per build and inlines it as
// `__BUILD_COMMIT__` (a Vite `define`): the same string in the prerendered page and in the
// client, so hydration finds what it would render.
// It is not SvelteKit's `version` (`kit.version.name`): that names the service worker's caches,
// and two builds of one commit (a rebuild with uncommitted changes, the two builds of the e2e
// tests) must not share them.

/** A full commit hash: SHA-1, or SHA-256 in a repository that uses it. */
const FULL = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

/**
 * The commit HEAD points at: what `git` prints (`git rev-parse HEAD`), else `githubSha` (the
 * `GITHUB_SHA` of GitHub Actions), else '' (no git, not a repository, no commit yet). Never
 * throws: a build doesn't fail over it.
 */
export function resolveCommit(git: () => string, githubSha?: string): string {
	for (const read of [git, () => githubSha ?? '']) {
		try {
			const sha = read().trim().toLowerCase();
			if (FULL.test(sha)) return sha;
		} catch {
			// no git, or not a repository: the next source
		}
	}
	return '';
}
