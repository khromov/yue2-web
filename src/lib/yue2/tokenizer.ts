// The frozen text + ABC tokenizer of YuE2: Qwen's byte-level BPE (qwen.tiktoken).
// Port of yue2.cpp src/bpe.h: NFC normalization, the GPT-2/Qwen pre-tokenizer pattern, then
// rank-ordered merges over bytes. Special tokens never match inside text; the protocol places
// them by id.

// Matched alternative by alternative at each position, the first that matches winning:
// contractions | optional non-letter + letters | one digit | optional space + symbols + line
// breaks | whitespace up to the last line break | whitespace minus its last char | whitespace
// "Whitespace" is Unicode White_Space, as yue2.cpp's uni_is_space and tiktoken define it: unlike JS
// \s it includes U+0085 and excludes U+FEFF.
const WS =
	'\\t\\n\\v\\f\\r \\u0085\\u00A0\\u1680\\u2000-\\u200A\\u2028\\u2029\\u202F\\u205F\\u3000';
const PRE_TOKENIZE = new RegExp(
	"'[sS]|'[tT]|'[rR][eE]|'[vV][eE]|'[mM]|'[lL][lL]|'[dD]|[^\\r\\n\\p{L}\\p{N}]?\\p{L}+|\\p{N}|" +
		` ?[^${WS}\\p{L}\\p{N}]+[\\r\\n]*|[${WS}]*[\\r\\n]+|[${WS}]+(?![^${WS}])|[${WS}]+`,
	'gu'
);

const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: false });

/** Bytes as a latin1 string: a cheap, exact Map key for byte sequences. */
function bytesKey(bytes: Uint8Array, start: number, end: number): string {
	let s = '';
	for (let i = start; i < end; i++) s += String.fromCharCode(bytes[i]);
	return s;
}

export class Tokenizer {
	/** byte string (latin1) -> rank (= token id) */
	private ranks = new Map<string, number>();
	/** token id -> bytes */
	private pieces: Uint8Array[] = [];
	private cache = new Map<string, number[]>();

	/** Parse a .tiktoken file: one "base64(bytes) rank" per line. */
	constructor(tiktoken: string) {
		for (const line of tiktoken.split('\n')) {
			if (!line) continue;
			const sp = line.indexOf(' ');
			const bin = atob(line.slice(0, sp));
			const rank = Number(line.slice(sp + 1));
			this.ranks.set(bin, rank);
			const bytes = new Uint8Array(bin.length);
			for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
			this.pieces[rank] = bytes;
		}
	}

	get size(): number {
		return this.pieces.length;
	}

	/** BPE of one pre-tokenized chunk: repeatedly merge the adjacent pair of lowest rank. */
	private encodeChunk(chunk: string, out: number[]) {
		const cached = this.cache.get(chunk);
		if (cached) {
			for (const id of cached) out.push(id);
			return;
		}
		const bytes = encoder.encode(chunk);
		const whole = this.ranks.get(bytesKey(bytes, 0, bytes.length));
		let ids: number[];
		if (whole !== undefined) {
			ids = [whole];
		} else {
			// parts[i] = start offset of the i-th symbol; a sentinel closes the last one
			const parts: number[] = [];
			for (let i = 0; i <= bytes.length; i++) parts.push(i);
			const rankOf = (i: number) =>
				i + 2 < parts.length
					? (this.ranks.get(bytesKey(bytes, parts[i], parts[i + 2])) ?? Infinity)
					: Infinity;
			for (;;) {
				let best = Infinity;
				let at = -1;
				for (let i = 0; i + 2 < parts.length; i++) {
					const r = rankOf(i);
					if (r < best) {
						best = r;
						at = i;
					}
				}
				if (at < 0) break;
				parts.splice(at + 1, 1);
			}
			ids = [];
			for (let i = 0; i + 1 < parts.length; i++) {
				const r = this.ranks.get(bytesKey(bytes, parts[i], parts[i + 1]));
				if (r === undefined) throw new Error('tokenizer: byte without a rank');
				ids.push(r);
			}
		}
		if (this.cache.size < 50000) this.cache.set(chunk, ids);
		for (const id of ids) out.push(id);
	}

	encode(text: string): number[] {
		const out: number[] = [];
		for (const m of text.normalize('NFC').matchAll(PRE_TOKENIZE)) this.encodeChunk(m[0], out);
		return out;
	}

	/** Decode text ids (special and codec ids are skipped). */
	decode(ids: ArrayLike<number>): string {
		let len = 0;
		for (let i = 0; i < ids.length; i++) len += this.pieces[ids[i]]?.length ?? 0;
		const buf = new Uint8Array(len);
		let at = 0;
		for (let i = 0; i < ids.length; i++) {
			const p = this.pieces[ids[i]];
			if (!p) continue;
			buf.set(p, at);
			at += p.length;
		}
		return decoder.decode(buf);
	}

	/** Bytes of one id (for streaming decode). */
	piece(id: number): Uint8Array | undefined {
		return this.pieces[id];
	}
}

/** Incremental UTF-8 decode of a token stream (multi-byte characters can span tokens). */
export class StreamDecoder {
	private dec = new TextDecoder('utf-8', { fatal: false });
	constructor(private tok: Tokenizer) {}
	push(id: number): string {
		const p = this.tok.piece(id);
		return p ? this.dec.decode(p, { stream: true }) : '';
	}
	flush(): string {
		return this.dec.decode();
	}
}
