// The page is prerendered in English with the default settings, and hydrates as such. When the
// visitor's page will differ (another language, settings saved by an earlier visit), the inline
// script of src/app.html holds it hidden (`<html data-hold>`) until the app has switched, so
// that no English or default frame shows first. English first visits are never held.
//
// Fallbacks, so the page is never hidden for good: no JavaScript, no hold; the app failing to
// start shows it at once; anything else, a CSS timer in src/app.html shows it after a few seconds.

/** Set by src/app.html while the page is held. */
export const HOLD_ATTRIBUTE = 'data-hold';
/** Set once the app has started: hydrated, in the visitor's language, with their settings. */
export const READY_ATTRIBUTE = 'data-ready';

/** The app has started: show the page as it is now. */
export function release() {
	const root = document.documentElement;
	if (root.hasAttribute(HOLD_ATTRIBUTE)) {
		// Transitions are off while held: settle the styles of what the app just changed (the mode
		// switch's thumb, say) before they are on again, so the page appears as it is instead of
		// animating into it
		void root.offsetWidth;
		root.removeAttribute(HOLD_ATTRIBUTE);
	}
	root.setAttribute(READY_ATTRIBUTE, '');
}
