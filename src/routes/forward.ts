// Share links made before the editor took '/' (#song=…, src/lib/ui/share.ts) point there: they go to
// Quick song, with their query and fragment as they are. The inline script of src/app.html does the
// same before anything shows (locales.spec.ts keeps the two in step); this is for a link pasted
// into the open editor.

/** Where a page at `base` (the base path with its slash) goes on to; null: it stays. */
export function forwardTo(
	at: Pick<Location, 'pathname' | 'search' | 'hash'>,
	base: string
): string | null {
	if (at.pathname !== base && at.pathname !== `${base}index.html`) return null;
	if (!new URLSearchParams(at.hash.replace(/^#/, '')).has('song')) return null;
	return `${base}quick${at.search}${at.hash}`;
}
