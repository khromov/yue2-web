// Keeps the page's address and the studio together: a tab is a step back and forth in the
// browser's history, and a link to a project opens it. Works without a component: SvelteKit's
// shallow routing changes the address, and its page state tells of the back button and of links.

import { goto } from '$app/navigation';
import { page } from '$app/state';
import { untrack } from 'svelte';
import { readAddress, writeAddress, type Address } from './address';

export interface AddressBook {
	/** The address as it is now. */
	read(): Address;
	/** `replace`: no step for the back button. */
	write(to: Address, replace: boolean): void;
}

/**
 * `onChange` is told when the address changed by itself: the back button, or a link. In the browser
 * only; the page it is called on is the studio's, and other pages' addresses don't concern it.
 */
export function keepAddress(onChange: (a: Address) => void): AddressBook {
	const home = location.pathname;
	const read = () => readAddress(location.search);
	/** One change after the other: they come before the router has started, too. */
	let last: Promise<unknown> = Promise.resolve();
	/** Changes of our own under way: what the address says between them is not news. */
	let writing = 0;
	const change = async (to: Address, replace: boolean) => {
		if (location.pathname !== home) return;
		const search = writeAddress(location.search, to);
		if (search === location.search) return;
		const url = location.pathname + search + location.hash;
		// eslint-disable-next-line svelte/no-navigation-without-resolve -- this page, as it is
		await goto(url, { shallow: true, replace }).catch(() =>
			history.replaceState(history.state, '', url)
		);
	};
	const write = (to: Address, replace: boolean) => {
		writing++;
		last = last.then(() => change(to, replace)).finally(() => writing--);
	};
	$effect.root(() => {
		$effect(() => {
			// what tells of a change; location has it already
			void (page.shallow?.url ?? page.url).href;
			if (!writing && location.pathname === home) untrack(() => onChange(read()));
		});
	});
	return { read, write };
}
