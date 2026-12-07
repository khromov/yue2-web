// A small ID3v2.3 tag (title, encoder, length, comment). v2.3 rather than v2.4: it is the
// version every player reads. Text is Latin-1 when it fits, else UTF-16 with a byte-order mark.

export interface Id3Fields {
	title?: string;
	/** Software and settings used for encoding (TSSE). */
	encoder?: string;
	/** Length in milliseconds (TLEN). */
	lengthMs?: number;
	comment?: string;
}

/** Longest text kept per field, in characters (a style line can be any length). */
export const MAX_TEXT = 200;

/**
 * One line of text, as ID3v2.3 text frames need: control characters (CR and LF included, and
 * NUL, which would end the string) become spaces, runs of spaces one, and it is cut to `max`
 * characters (whole code points) with an ellipsis.
 */
export function oneLine(s: string, max = MAX_TEXT): string {
	let out = '';
	// look at a bounded prefix only (a huge input must not cost more than a short one), without
	// the half of a surrogate pair the cut may leave
	const head = s.slice(0, max * 4).replace(/[\uD800-\uDBFF]$/, '');
	for (const ch of head) {
		const c = ch.codePointAt(0)!;
		out += c < 0x20 || (c >= 0x7f && c < 0xa0) ? ' ' : ch;
	}
	const chars = [...out.replace(/\s+/g, ' ').trim()];
	return chars.length > max
		? chars
				.slice(0, max - 1)
				.join('')
				.trimEnd() + '…'
		: chars.join('');
}

const isLatin1 = (s: string) => {
	for (let i = 0; i < s.length; i++) if (s.charCodeAt(i) > 0xff) return false;
	return true;
};

/** A string in text encoding 0 (Latin-1) or 1 (UTF-16 with BOM), optionally NUL-terminated. */
function text(s: string, encoding: 0 | 1, terminate = false): Uint8Array {
	if (encoding === 0) {
		const out = new Uint8Array(s.length + (terminate ? 1 : 0));
		for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
		return out;
	}
	// little-endian BOM, then the UTF-16 code units JS strings already are
	const out = new Uint8Array(2 + 2 * s.length + (terminate ? 2 : 0));
	out[0] = 0xff;
	out[1] = 0xfe;
	for (let i = 0; i < s.length; i++) {
		out[2 + 2 * i] = s.charCodeAt(i) & 0xff;
		out[3 + 2 * i] = s.charCodeAt(i) >> 8;
	}
	return out;
}

const ascii = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0));

function concat(parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
	const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
	let at = 0;
	for (const p of parts) {
		out.set(p, at);
		at += p.length;
	}
	return out;
}

/** A v2.3 frame: id, size (plain 32-bit big-endian, unlike the tag's), no flags, body. */
function frame(id: string, ...body: Uint8Array[]): Uint8Array {
	const content = concat(body);
	const header = new Uint8Array(10);
	header.set(ascii(id));
	new DataView(header.buffer).setUint32(4, content.length);
	return concat([header, content]);
}

function textFrame(id: string, value: string): Uint8Array {
	const encoding = isLatin1(value) ? 0 : 1;
	return frame(id, Uint8Array.of(encoding), text(value, encoding));
}

/** The tag, or no bytes at all when there is nothing to put in it. */
export function id3v2(fields: Id3Fields): Uint8Array<ArrayBuffer> {
	const title = oneLine(fields.title ?? '');
	const encoder = oneLine(fields.encoder ?? '');
	const comment = oneLine(fields.comment ?? '');
	const frames: Uint8Array[] = [];
	if (title) frames.push(textFrame('TIT2', title));
	if (encoder) frames.push(textFrame('TSSE', encoder));
	const ms = fields.lengthMs;
	if (ms !== undefined && Number.isFinite(ms) && ms >= 0)
		frames.push(textFrame('TLEN', String(Math.round(ms))));
	if (comment) {
		const encoding = isLatin1(comment) ? 0 : 1;
		// encoding, language, an empty short description, then the comment itself
		const head = Uint8Array.of(encoding, ...ascii('eng'));
		frames.push(frame('COMM', head, text('', encoding, true), text(comment, encoding)));
	}
	if (!frames.length) return new Uint8Array(0);
	const body = concat(frames);
	const n = body.length;
	// "ID3", version 2.3.0, no flags, then the size as four 7-bit bytes ("syncsafe")
	const header = Uint8Array.of(
		...ascii('ID3'),
		3,
		0,
		0,
		(n >> 21) & 0x7f,
		(n >> 14) & 0x7f,
		(n >> 7) & 0x7f,
		n & 0x7f
	);
	return concat([header, body]);
}
