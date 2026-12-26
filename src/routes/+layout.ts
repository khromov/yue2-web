// Prerendered with server-side rendering, in English: build/quick.html holds the whole of Quick song
// with the default settings, build/index.html a page about the studio, for visitors without
// JavaScript and for crawlers. The browser hydrates them as such, then puts in the visitor's
// language and saved settings, and the studio (+layout.svelte, +page.svelte).
// The dev pages stay client-only (dev/+layout.ts).
export const prerender = true;
