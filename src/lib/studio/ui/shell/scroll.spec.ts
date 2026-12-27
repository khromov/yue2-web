import { expect, it } from 'vitest';
import { ScrollKeeper, type Scroller } from './scroll';

const el = (name?: string, left = 0, top = 0): Scroller => ({
	scrollLeft: left,
	scrollTop: top,
	dataset: name === undefined ? {} : { keepScroll: name }
});

it('brings each tab back to where it was, with what scrolls inside it', () => {
	const keeper = new ScrollKeeper();
	const page = el(undefined, 0, 300);
	keeper.keep('song', page);
	keeper.keep('stems', el('lanes', 900, 40));

	keeper.restore('levels', [page]);
	expect(page.scrollTop).toBe(0);

	const [lanes, other] = [el('lanes'), el('takes', 5, 5)];
	keeper.restore('stems', [page, lanes, other]);
	expect([lanes.scrollLeft, lanes.scrollTop]).toEqual([900, 40]);
	expect(other.scrollLeft).toBe(5);

	keeper.restore('song', [page]);
	expect(page.scrollTop).toBe(300);

	keeper.forget();
	keeper.restore('song', [page]);
	expect(page.scrollTop).toBe(0);
});
