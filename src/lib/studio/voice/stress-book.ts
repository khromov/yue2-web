// Where Ukrainian words are stressed: a dictionary of 2.9 million forms in the packed file that comes
// with the voice. It is read where it lies: unpacked into words it would take a second and hundreds
// of megabytes, and a song asks for some hundred of them.
//
// The file: "TVSTRESS1"; the numbers of forms, of blocks and of bytes in the index; the index, which is
// the first form of each block with its length before it; where each block begins; the blocks. In a
// block each form is written as how many bytes it shares with the last, how many come new, those, how
// many stresses it has and after which letters they are. All in the order of their UTF-8 bytes.

const MAGIC = 'TVSTRESS1';
/** Bytes; the longest form has some 70. */
const LONGEST = 256;

export interface Neighbour {
	/** So many of its first letters are the same. */
	shared: number;
	stress: readonly number[];
}

export class StressBook {
	private readonly view: DataView;
	/** Where in the file the first form of each block is written. */
	private readonly firsts: Uint32Array;
	/** Where the list of the blocks' places begins, and the first block. */
	private readonly places: number;
	private readonly blocks: number;

	/** `file`: unpacked from its gzip. */
	constructor(private readonly file: Uint8Array) {
		this.view = new DataView(file.buffer, file.byteOffset, file.byteLength);
		if (new TextDecoder().decode(file.subarray(0, MAGIC.length)) !== MAGIC)
			throw new Error('This is not the stress dictionary.');
		const count = this.view.getUint32(MAGIC.length + 4, true);
		let at = MAGIC.length + 12;
		this.places = at + this.view.getUint32(MAGIC.length + 8, true);
		this.blocks = this.places + 4 * count;
		this.firsts = new Uint32Array(count);
		for (let i = 0; i < count; i++) {
			this.firsts[i] = at;
			at += 1 + file[at];
		}
	}

	/** After how many of its letters a stress is, for each it may have; none: it has one syllable. */
	find(word: string): readonly number[] | null {
		return this.look(word).found;
	}

	/** Of the two forms it would stand between, the one that begins more like it. */
	like(word: string): Neighbour {
		const { before, after } = this.look(word);
		return after.shared > before.shared ? after : before;
	}

	private look(word: string) {
		const { file } = this;
		const key = new TextEncoder().encode(word);
		const none: Neighbour = { shared: 0, stress: [] };
		let before = none;
		const form = new Uint8Array(LONGEST);
		for (let at = this.blockOf(key); at < file.length;) {
			const [same, more] = [file[at], file[at + 1]];
			form.set(file.subarray(at + 2, at + 2 + more), same);
			at += 2 + more;
			const stress = file.subarray(at + 1, at + 1 + file[at]);
			at += 1 + file[at];
			const length = same + more;
			const alike = sharedBytes(form.subarray(0, length), key);
			if (alike === key.length && alike === length)
				return { found: Array.from(stress), before, after: none };
			const here = { shared: lettersIn(key, alike), stress: Array.from(stress) };
			if (comesAfter(form.subarray(0, length), key, alike))
				return { found: null, before, after: here };
			before = here;
		}
		return { found: null, before, after: none };
	}

	/** Where the last block begins whose first form doesn't come after `key`. */
	private blockOf(key: Uint8Array): number {
		const { file, firsts } = this;
		let low = 0;
		let high = firsts.length;
		while (low < high) {
			const middle = (low + high) >> 1;
			const from = firsts[middle] + 1;
			const first = file.subarray(from, from + file[from - 1]);
			if (comesAfter(first, key, sharedBytes(first, key))) high = middle;
			else low = middle + 1;
		}
		return this.blocks + this.view.getUint32(this.places + 4 * Math.max(0, low - 1), true);
	}
}

function sharedBytes(a: Uint8Array, b: Uint8Array): number {
	const most = Math.min(a.length, b.length);
	let n = 0;
	while (n < most && a[n] === b[n]) n++;
	return n;
}

const comesAfter = (a: Uint8Array, b: Uint8Array, shared: number) =>
	shared < a.length && (shared === b.length || a[shared] > b[shared]);

/** Whole letters in the first `bytes` of it: a byte 10xxxxxx goes on with the letter before. */
function lettersIn(text: Uint8Array, bytes: number): number {
	let n = 0;
	for (let i = 0; i < bytes; i++) if ((text[i] & 0xc0) !== 0x80) n++;
	// the first half of a letter is none
	return bytes < text.length && (text[bytes] & 0xc0) === 0x80 ? n - 1 : n;
}
