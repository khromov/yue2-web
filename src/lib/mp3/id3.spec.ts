import { describe, expect, it } from 'vitest';
import { MAX_TEXT, id3v2, oneLine } from './id3';

/** The tag's frames by id, checking the header and that the frames fill the stated size. */
function frames(tag: Uint8Array) {
	expect(String.fromCharCode(...tag.subarray(0, 5))).toBe('ID3\x03\x00');
	expect(tag.subarray(6, 10).every((b) => b < 0x80)).toBe(true); // syncsafe
	const size = (tag[6] << 21) | (tag[7] << 14) | (tag[8] << 7) | tag[9];
	expect(tag.length).toBe(10 + size);
	const out = new Map<string, Uint8Array>();
	const v = new DataView(tag.buffer, tag.byteOffset);
	for (let at = 10; at < tag.length;) {
		const n = v.getUint32(at + 4);
		out.set(String.fromCharCode(...tag.subarray(at, at + 4)), tag.subarray(at + 10, at + 10 + n));
		at += 10 + n;
	}
	return out;
}

const utf16 = (b: Uint8Array) => {
	expect([b[0], b[1]]).toEqual([0xff, 0xfe]);
	return new TextDecoder('utf-16le').decode(b.subarray(2));
};

/** A text frame's value. */
function value(body: Uint8Array): string {
	return body[0] === 0 ? String.fromCharCode(...body.subarray(1)) : utf16(body.subarray(1));
}

describe('id3v2', () => {
	it('writes a comment that is not Latin-1 as UTF-16, with an empty description', () => {
		const comm = frames(id3v2({ comment: 'Пісня · 1' })).get('COMM')!;
		expect(comm[0]).toBe(1);
		expect(String.fromCharCode(...comm.subarray(1, 4))).toBe('eng');
		expect([...comm.subarray(4, 8)]).toEqual([0xff, 0xfe, 0, 0]); // BOM, then the terminator
		expect(utf16(comm.subarray(8))).toBe('Пісня · 1');
	});

	it('keeps emoji whole (surrogate pairs) and Latin-1 text as Latin-1', () => {
		const tag = frames(id3v2({ title: '🎵 Song 🎸', encoder: 'LAME 3.100 -V 0, -1 dB' }));
		expect(tag.get('TIT2')![0]).toBe(1);
		expect(value(tag.get('TIT2')!)).toBe('🎵 Song 🎸');
		expect(tag.get('TSSE')![0]).toBe(0);
		expect(value(tag.get('TSSE')!)).toBe('LAME 3.100 -V 0, -1 dB');
	});

	it('makes every field one line, without control characters', () => {
		const tag = frames(id3v2({ title: 'Line one\r\nLine two\tend\0', comment: 'a\n\nb' }));
		expect(value(tag.get('TIT2')!)).toBe('Line one Line two end');
		expect(String.fromCharCode(...tag.get('COMM')!.subarray(5))).toBe('a b');
	});

	it('cuts a huge title, quickly and without running out of stack', () => {
		const t0 = performance.now();
		const tag = frames(id3v2({ title: 'la '.repeat(2_000_000) }));
		expect(performance.now() - t0).toBeLessThan(1000);
		const title = value(tag.get('TIT2')!);
		expect([...title]).toHaveLength(MAX_TEXT);
		expect(title.endsWith('…')).toBe(true);
		// a big tag still has a correct syncsafe size (checked by frames())
		frames(id3v2({ title: 'é'.repeat(MAX_TEXT), comment: 'x'.repeat(MAX_TEXT) }));
	});

	it('never splits a surrogate pair when it cuts', () => {
		expect(oneLine('😀'.repeat(500), 10)).toBe('😀'.repeat(9) + '…');
		expect(oneLine('a'.repeat(39) + '😀', 10)).toBe('a'.repeat(9) + '…');
		// the read limit (4 × 10 code units) falls inside the pair: no half of it is left over
		expect(oneLine(' '.repeat(39) + '😀', 10)).toBe('');
	});

	it('writes the length only when it is a length, and no tag at all when there is nothing', () => {
		expect(id3v2({})).toHaveLength(0);
		expect(id3v2({ title: ' \r\n ', comment: '\0', lengthMs: NaN })).toHaveLength(0);
		expect(id3v2({ lengthMs: Infinity })).toHaveLength(0);
		expect(id3v2({ lengthMs: -1 })).toHaveLength(0);
		expect(value(frames(id3v2({ lengthMs: 5300.4 })).get('TLEN')!)).toBe('5300');
	});
});
