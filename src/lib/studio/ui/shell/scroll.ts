// Where each tab was scrolled to. A tab goes away when another is opened, and comes back as it was
// left. What scrolls inside a tab by itself (a timeline, a list) says so with data-keep-scroll and
// a name of its own.

interface Place {
	left: number;
	top: number;
}

/** The part of an element this needs. */
export interface Scroller {
	scrollLeft: number;
	scrollTop: number;
	dataset: DOMStringMap;
}

export class ScrollKeeper {
	private readonly places = new Map<string, Place>();

	/** The name of what scrolled in a tab; the page of the tab itself has none. */
	private key = (tab: string, el: Scroller) => `${tab} ${el.dataset.keepScroll ?? ''}`;

	keep(tab: string, el: Scroller) {
		this.places.set(this.key(tab, el), { left: el.scrollLeft, top: el.scrollTop });
	}

	/** Everything in `all` that was scrolled before; what never was stays where it is. */
	restore(tab: string, all: Iterable<Scroller>) {
		for (const el of all) {
			const place = this.places.get(this.key(tab, el));
			if (!place) {
				// the page is the same element for all tabs: another one's place is not this one's
				if (el.dataset.keepScroll === undefined) el.scrollLeft = el.scrollTop = 0;
				continue;
			}
			el.scrollLeft = place.left;
			el.scrollTop = place.top;
		}
	}

	/** Another song: its tabs begin at their top. */
	forget() {
		this.places.clear();
	}
}
