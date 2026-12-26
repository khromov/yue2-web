import { describe, expect, test } from 'bun:test';
import { redact } from '../src/redact';

describe('redact (what the page reads of a server failure)', () => {
	test('hides URLs and paths of this machine', () => {
		expect(redact('HTTP 404 for http://10.0.0.5:8090/goldhub/YuE2/x.gguf')).toBe(
			'HTTP 404 for [a server file]'
		);
		expect(redact("ENOSPC: no space left on device, write '/models/goldhub/x.gguf'")).toBe(
			"ENOSPC: no space left on device, write '[a server path]'"
		);
		expect(redact('Refusing a model path outside /models: ../x')).toBe(
			'Refusing a model path outside [a server path]: ../x'
		);
	});

	test('hides paths of a Windows machine', () => {
		expect(redact('cannot read C:\\Users\\Ann Lee\\models\\x y\\YuE2-Q6_K.gguf')).toBe(
			'cannot read [a server path]'
		);
		expect(redact("EBUSY: busy, open 'd:/models/x.gguf' (again)")).toBe(
			"EBUSY: busy, open '[a server path]' (again)"
		);
		expect(redact('no shader a.spv in \\\\nas\\songs\\kernels')).toBe(
			'no shader a.spv in [a server path]'
		);
		// a folder's name may go on after a comma: rather too much is hidden than a piece left
		expect(redact('cannot read C:\\a, b\\c.wav')).toBe('cannot read [a server path]');
	});

	test('leaves the pipeline’s own words alone', () => {
		for (const m of [
			'The score guard stopped the run: the score has no key (K:).',
			'The prompt (812 tokens) plus the budget (24000) exceeds the context of 24576.',
			'Stage 5/9 and/or 3/4 time',
			'K:C, then a: \\n is no path'
		])
			expect(redact(m)).toBe(m);
	});
});
