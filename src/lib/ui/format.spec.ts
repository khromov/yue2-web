import { describe, expect, it } from 'vitest';
import { formatBytes, slug } from './format';

describe('format', () => {
	it('formats tiny and huge byte counts', () => {
		expect(formatBytes(0.5)).toBe('1 B');
		expect(formatBytes(3769449792)).toBe('3.77 GB');
	});

	it('slugs drop accents and keep scripts whole', () => {
		expect(slug('Le soir est tombé, envolés')).toBe('le-soir-est-tombé-envolés');
		expect(slug('朝の光が窓をたたく')).toBe('朝の光が窓をたたく');
		expect(slug('!!!')).toBe('song');
	});
});
