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

	interface Window {
		/** Set by src/app.html while it holds the page: stops its fallbacks (src/lib/ui/hold.ts). */
		__yue2Hold?: () => void;
	}
}

export {};
