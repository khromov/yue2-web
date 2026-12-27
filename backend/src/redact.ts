// What the page may read of a failure on the server. A job's error goes to its visitor as text;
// a download or file error names an internal mirror's URL or a path on this machine, which stay
// in the server's log (the GPU process logs every failure in full).

const URL_RE = /\b[a-z][a-z0-9+.-]*:\/\/[^\s'"`)\]]+/gi;
/** An absolute path, at the start or after a space, quote or bracket (not "5/9" or "and/or"). */
const PATH_RE = /(^|[\s'"`([])\/[^\s'"`)\]:,;]+/g;

/**
 * The same on Windows: from a drive's letter or the two backslashes of another machine's name. Folders may have
 * spaces in their names, as people's own often do; only a file's name ends at one.
 */
const WINDOWS_PATH_RE =
	/(^|[\s'"`([])(?:[a-z]:[\\/]|\\\\)(?:[^\\/:*?"'`<>|\r\n]+[\\/])*[^\\/:*?"'`<>|\s,;)\]]*/gi;

/** In quotes a path ends where they do, whatever is in it. */
const QUOTED_RE = /(["'])(?:\/|[a-z]:[\\/]|\\\\)[^"'\r\n]*\1/gi;

const PLACE = '[a server path]';

export function redact(message: string): string {
	return message
		.replace(QUOTED_RE, `$1${PLACE}$1`)
		.replace(URL_RE, '[a server file]')
		.replace(WINDOWS_PATH_RE, `$1${PLACE}`)
		.replace(PATH_RE, `$1${PLACE}`);
}

/**
 * What a program on this machine says, without paths of it. Behind one that is not in quotes the rest of its part
 * goes too: a folder's name may have spaces in it, and then nobody can tell where the path ends.
 */
export function withoutPaths(said: string): string {
	return said
		.split('; ')
		.map((part) => {
			// what is marked already is no path
			const safe = redact(part);
			const at = safe.search(/(?<!["'])\[a server path\]/);
			return at < 0 ? safe : safe.slice(0, at + PLACE.length);
		})
		.join('; ');
}
