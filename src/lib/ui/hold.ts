// The page is prerendered in English with the default settings, and hydrates as such. When the
// visitor's page will differ (another language, saved settings, a model mirror), the inline
// script of src/app.html holds it hidden (`<html data-hold>`) until the app has switched, so that
// no English or default frame shows first. English first visits are never held.
//
// Fallbacks, so the page is never hidden for good, each showing the English page as prerendered
// (lang="en"): without JavaScript nothing is held; app.html shows the page at once when the app
// fails to load or throws while starting, and after 12 s when it hangs (with a CSS timer too,
// for when no script runs any more).

/** Set by src/app.html while the page is held. */
export const HOLD_ATTRIBUTE = 'data-hold';
/** Set once the app has started: hydrated, in the visitor's language, with their settings. */
export const READY_ATTRIBUTE = 'data-ready';

/** What the app still does before the page shows (holdFor()). */
const holding: Promise<unknown>[] = [];

/**
 * Show the page only once `work` has settled too, for what the app changes after its first
 * await (a share link, read asynchronously). app.html's 12 s fallback still applies.
 */
export function holdFor(work: Promise<unknown>) {
	holding.push(work);
}

/** Settles once all the work held for has, failed or not. */
export function heldWork(): Promise<unknown> {
	return Promise.allSettled(holding);
}

/**
 * The app has started: show the page as it is now, in `lang`, the language it shows (a fallback
 * of app.html may have set English after the app had switched).
 */
export function release(lang: string) {
	const root = document.documentElement;
	// app.html's fallbacks are no longer needed
	window.__yue2Hold?.();
	root.lang = lang;
	if (root.hasAttribute(HOLD_ATTRIBUTE)) {
		// Transitions are off while held: settle the styles of what the app just changed (the mode
		// switch's thumb, say) before they are on again, so the page appears as it is instead of
		// animating into it
		void root.offsetWidth;
		root.removeAttribute(HOLD_ATTRIBUTE);
		root.removeAttribute('aria-busy');
	}
	root.setAttribute(READY_ATTRIBUTE, '');
}
