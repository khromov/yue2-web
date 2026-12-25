/**
 * A name for a key: cut in its middle where it would be too long to read there. Two voices of one
 * kind differ at the end, "Backing vocals, high" and "Backing vocals, low".
 */
export function shortName(name: string, most = 16): string {
	if (name.length <= most) return name;
	const end = Math.floor((most - 1) / 2);
	return `${name.slice(0, most - 1 - end).trimEnd()}…${name.slice(-end).trimStart()}`;
}

/** A name in two: where there is no room for all of it the first gives way, and the end stays. */
export function nameEnds(name: string, kept = 7): [start: string, end: string] {
	const at = name.length > 2 * kept ? name.length - kept : name.length;
	return [name.slice(0, at), name.slice(at)];
}
