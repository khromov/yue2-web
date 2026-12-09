// Keep the screen on while the model works. A song takes minutes; a screen that dims and locks
// meanwhile leaves the visitor a dark device, and on phones and some laptops the browser then
// throttles or freezes the tab and its GPU work. The Screen Wake Lock API
// (navigator.wakeLock): where it is missing or refused (power saving, a permissions policy, an
// insecure origin), the run goes on as before and the screen may dim.

/**
 * Hold a screen wake lock until the returned function is called. The browser drops the lock
 * whenever the page is hidden (another tab, a minimized window); it is asked for again each time
 * the page shows. Never throws.
 */
export function keepAwake(): () => void {
	if (typeof navigator === 'undefined' || !('wakeLock' in navigator) || !navigator.wakeLock) {
		return () => {};
	}
	const wakeLock = navigator.wakeLock;
	let held = true;
	let sentinel: WakeLockSentinel | null = null;
	let requesting = false;
	/** The page was shown again while a request was in flight: ask again once it settles. */
	let again = false;

	async function acquire() {
		if (!held || sentinel || document.visibilityState !== 'visible') return;
		if (requesting) {
			again = true;
			return;
		}
		requesting = true;
		try {
			const s = await wakeLock.request('screen');
			if (!held) {
				void s.release().catch(() => {});
				return;
			}
			sentinel = s;
			// Dropped by the browser (the page hidden, the battery low): forget it, to ask again
			s.addEventListener('release', () => {
				if (sentinel === s) sentinel = null;
			});
		} catch {
			/* refused: the screen may dim */
		} finally {
			requesting = false;
			if (again) {
				again = false;
				void acquire();
			}
		}
	}

	const onVisibility = () => void acquire();
	document.addEventListener('visibilitychange', onVisibility);
	void acquire();

	return () => {
		if (!held) return;
		held = false;
		document.removeEventListener('visibilitychange', onVisibility);
		const s = sentinel;
		sentinel = null;
		void s?.release().catch(() => {});
	};
}
