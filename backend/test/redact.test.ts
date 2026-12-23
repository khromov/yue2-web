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

	test('leaves the pipeline’s own words alone', () => {
		for (const m of [
			'The score guard stopped the run: the score has no key (K:).',
			'The prompt (812 tokens) plus the budget (24000) exceeds the context of 24576.',
			'Stage 5/9 and/or 3/4 time'
		])
			expect(redact(m)).toBe(m);
	});
});
