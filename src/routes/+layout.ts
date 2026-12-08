// Prerendered with server-side rendering: build/index.html holds the whole main page in English
// with the default settings, for visitors without JavaScript and for crawlers. The browser
// hydrates it as such, then applies the visitor's language and saved settings (+layout.svelte).
// The dev pages stay client-only (dev/+layout.ts).
export const prerender = true;
