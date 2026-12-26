import { expect, it } from 'vitest';
import { STRENGTH_RANGE, USUAL_STRENGTH } from '../../state/settings';
import { howStrong } from './strength';

it('goes from loose to strongest, with the usual one at rest', () => {
	for (const which of ['style', 'lyrics'] as const) {
		const [least, most] = STRENGTH_RANGE[which];
		const say = (v: number) => howStrong(v, STRENGTH_RANGE[which], USUAL_STRENGTH[which]);
		expect(say(least)).toBe('loose');
		expect(say(USUAL_STRENGTH[which] - 0.3)).toBe('lighter');
		expect(say(USUAL_STRENGTH[which])).toBe('usual');
		expect(say(USUAL_STRENGTH[which] + 0.3)).toBe('stronger');
		expect(say(most)).toBe('strongest');
	}
});
