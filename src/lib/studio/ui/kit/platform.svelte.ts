// What keyboard this is, for the shortcuts as they are written. The page is rendered for everybody
// (Ctrl) before it is known: components ask in an effect.

import { isMac } from './shortcuts';

let mac = $state(false);

export const platform = {
	get mac() {
		return mac;
	},
	/** In the browser: `$effect(platform.look)`. */
	look: () => {
		mac = isMac();
	}
};
