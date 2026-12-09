// See https://svelte.dev/docs/kit/types#app.d.ts
// for information about these interfaces
declare global {
	namespace App {
		// interface Error {}
		// interface Locals {}
		// interface PageData {}
		// interface PageState {}
		// interface Platform {}
	}

	/** The full hash of the commit the site was built from, '' if unknown (src/lib/commit.ts). */
	const __BUILD_COMMIT__: string;

	interface ImportMetaEnv {
		/** The remote server that can make songs for this site (backend/), set at build time. */
		readonly VITE_REMOTE_SERVER?: string;
	}

	interface Window {
		/** Set by src/app.html while it holds the page: stops its fallbacks (src/lib/ui/hold.ts). */
		__yue2Hold?: () => void;
	}
}

export {};
