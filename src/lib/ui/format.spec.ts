import { describe, expect, it } from 'vitest';
import { formatBytes, formatMs, slug } from './format';

describe('format', () => {
	it('formats tiny and huge byte counts', () => {
		expect(formatBytes(0.5)).toBe('1 B');
		expect(formatBytes(3769449792)).toBe('3.77 GB');
		expect(formatBytes(0)).toBe('0 B');
	});

	it('writes sizes and times the UI language’s way', () => {
		expect(formatBytes(3769449792, 'sv')).toBe('3,77 GB');
		expect(formatBytes(3769449792, 'uk')).toBe('3,77 ГБ');
		expect(formatBytes(530497344, 'uk')).toBe('530 МБ');
		expect(formatBytes(12_500, 'sv')).toBe('12,5 kB');
		expect(formatMs(250)).toBe('250 ms');
		expect(formatMs(2500)).toBe('2.50 s');
		expect(formatMs(2500, 'sv')).toBe('2,50 s');
		expect(formatMs(2500, 'uk')).toBe('2,50 с');
		expect(formatMs(250, 'uk')).toBe('250 мс');
	});

	it('slugs drop accents and keep scripts whole', () => {
		expect(slug('Le soir est tombé, envolés')).toBe('le-soir-est-tombé-envolés');
		expect(slug('朝の光が窓をたたく')).toBe('朝の光が窓をたたく');
		expect(slug('!!!')).toBe('song');
	});
});
