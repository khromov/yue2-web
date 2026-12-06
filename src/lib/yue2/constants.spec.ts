import { describe, expect, it } from 'vitest';
import { ABC_END, CODEC_OFFSET, CODEC_SIZE, EOD, MUSIC_END, PHASES } from './constants';

describe('phase windows', () => {
	it('match yue2_phase_rows of yue2.cpp', () => {
		expect(PHASES.abc).toMatchObject({ row0: 0, rows: ABC_END + 1, lo: 0, hi: EOD });
		expect(PHASES.semantic).toMatchObject({ row0: MUSIC_END, rows: CODEC_SIZE + 1 });
		expect(PHASES.semantic.lo - PHASES.semantic.row0).toBe(CODEC_OFFSET - MUSIC_END);
	});
});
