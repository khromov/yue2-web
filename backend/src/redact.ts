// What the page may read of a failure on the server. A job's error goes to its visitor as text;
// a download or file error names an internal mirror's URL or a path on this machine, which stay
// in the server's log (the GPU process logs every failure in full).

const URL_RE = /\b[a-z][a-z0-9+.-]*:\/\/[^\s'"`)\]]+/gi;
/** An absolute path, at the start or after a space, quote or bracket (not "5/9" or "and/or"). */
const PATH_RE = /(^|[\s'"`([])\/[^\s'"`)\]:,;]+/g;

export function redact(message: string): string {
	return message.replace(URL_RE, '[a server file]').replace(PATH_RE, '$1[a server path]');
}
