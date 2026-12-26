import { describe, expect, it } from 'vitest';
import { placeBeside } from './place';

const view = { width: 1000, height: 700 };
const anchor = { left: 400, top: 300, width: 100, height: 30 };

describe('placing beside', () => {
	it('goes under what it belongs to, edges in line', () => {
		const size = { width: 200, height: 150 };
		expect(placeBeside(anchor, size, view)).toMatchObject({ left: 400, top: 336, side: 'bottom' });
		expect(placeBeside(anchor, size, view, { align: 'end' }).left).toBe(300);
		expect(placeBeside(anchor, size, view, { align: 'center' }).left).toBe(350);
	});

	it('goes to the other side only when there is more room', () => {
		const low = { ...anchor, top: 600 };
		expect(placeBeside(low, { width: 200, height: 150 }, view)).toMatchObject({
			top: 600 - 6 - 150,
			side: 'top'
		});
		// too high for either: it stays where there is most
		const high = placeBeside(anchor, { width: 200, height: 900 }, view);
		expect([high.side, high.room]).toEqual(['bottom', 700 - 330 - 6 - 8]);
		// above, what doesn't fit starts at the edge of the window
		expect(placeBeside(low, { width: 200, height: 900 }, view).top).toBe(8);
	});

	it('stays inside the window along the edge', () => {
		const size = { width: 300, height: 100 };
		expect(placeBeside({ ...anchor, left: 900 }, size, view).left).toBe(1000 - 8 - 300);
		expect(placeBeside({ ...anchor, left: -20 }, size, view).left).toBe(8);
	});

	it('works sideways', () => {
		const size = { width: 200, height: 100 };
		expect(placeBeside(anchor, size, view, { side: 'right' })).toMatchObject({
			left: 506,
			top: 300,
			side: 'right'
		});
		const right = { ...anchor, left: 850 };
		expect(placeBeside(right, size, view, { side: 'right' })).toMatchObject({
			left: 850 - 6 - 200,
			side: 'left'
		});
	});
});
