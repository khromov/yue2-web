// Starting the studio with the Blood engine on this computer, and what its licence asks to be shown.
// The lines are those of backend/README.md ("On your own Mac or PC") and blood/README.md ("The app",
// "On Linux", "On Windows" and "The C++ library").

const SOURCE = 'https://github.com/khromov/yue2-web';

/** Where the engine runs: on Metal on a Mac, on Vulkan elsewhere. */
export const SYSTEMS = ['mac', 'linux', 'windows'] as const;
export type System = (typeof SYSTEMS)[number];

const PAGE = 'bun install && bun run build';
/** It splits the songs and finds the notes, and makes the songs where Blood's own shaders don't do. */
const LIBRARY = [
	'git submodule update --init vendor/Ruach_Studio',
	'bun blood/ggmlengine/build.ts'
];
const AND_LIBRARY = LIBRARY.join(' && ');
const SERVER = 'blood pkg fetch && blood build server.main -o out/yue2-server';
const START = 'cd backend && LOCAL=1 PREFETCH=0 SERVE_SITE=../build ./out/yue2-server';

/**
 * In a copy of the source: the first line builds the engine, the server and the page, the second starts them.
 * Those of Windows are for PowerShell, whose older version, the one Windows comes with, has no `&&`.
 */
export const START_BLOOD: Record<System, readonly [build: string, start: string]> = {
	mac: [
		`(cd blood && blood pkg fetch && blood build app.main -o out/yue2-app) && ${AND_LIBRARY} && (cd backend && ${SERVER}) && ${PAGE}`,
		START
	],
	linux: [
		`(cd blood && bun kernels/vulkan/build.ts && blood pkg fetch && blood build vkcli.main -o out/yue2) && ${AND_LIBRARY} && (cd backend && ${SERVER}) && ${PAGE}`,
		START
	],
	windows: [
		`cd blood; bun kernels/vulkan/build.ts; blood pkg fetch; blood build vkcli.main -o out/yue2.exe; cd ..; ${LIBRARY.join('; ')}; cd backend; ${SERVER.replace(' && ', '; ')}; cd ..; bun install; bun run build`,
		"cd backend; $env:LOCAL='1'; $env:PREFETCH='0'; $env:SERVE_SITE='../build'; ./out/yue2-server.exe"
	]
};

/** The computer the page is open on, by its browser's user agent; a Mac where that says nothing. */
export function systemOf(userAgent: string): System {
	if (/Windows/i.test(userAgent)) return 'windows';
	return /Linux|X11|CrOS/i.test(userAgent) ? 'linux' : 'mac';
}

/** Where the page is then (PORT in backend/src/config.blood). */
export const BLOOD_ADDRESS = 'http://localhost:8787';
export const SOURCE_LINK = SOURCE;
export const BLOOD_HELP = `${SOURCE}/tree/main/backend#on-your-own-mac-or-pc`;
/** On the engine that takes over where Blood's own doesn't do. */
export const BLOOD_FALLBACK = `${SOURCE}/tree/main/blood#when-the-c-engine-takes-over`;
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
