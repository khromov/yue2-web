// Starting the studio with the Blood engine on a Mac, and what its licence asks to be shown. The
// lines are those of backend/README.md ("On your own Mac or PC") and blood/README.md ("The app").

const SOURCE = 'https://github.com/khromov/yue2-web';

/** In a copy of the source: the first builds the engine and the page, the second starts both. */
export const START_BLOOD = [
	'(cd blood && blood build app.main -o out/yue2-app) && bun install && bun run build',
	'cd backend && bun install && LOCAL=1 PREFETCH=0 SERVE_SITE=../build ENGINE=blood bun src/index.ts'
] as const;

/** Where the page is then (PORT in backend/src/config.ts). */
export const BLOOD_ADDRESS = 'http://localhost:8787';
export const SOURCE_LINK = SOURCE;
export const BLOOD_HELP = `${SOURCE}/tree/main/backend#on-your-own-mac-or-pc`;
export const BLOOD_SOURCE = `${SOURCE}/tree/main/blood`;

/**
 * Word for word: Ruach Studio's additional terms ask every page that offers the work to keep it
 * (blood/LICENSE-ADDITIONAL-TERMS.md, 1). Never shorten it.
 */
export const RUACH = {
	text: 'Based on Ruach Studio by Viktor Zhuromskyy',
	link: 'https://github.com/igrbible/Ruach_Studio',
	licence: 'GNU AGPL v3 or later'
} as const;
