// Whether the engine runs paced (Gpu.paced) unless told otherwise: on phones and tablets. Their
// GPU also draws the screen, and many cannot pause a long compute job to draw a frame: unpaced,
// a song can freeze the display for minutes (a Pixel 10 Pro's stayed frozen until a reboot).

/**
 * GPU vendors, as WebGPU adapters name them, that make only mobile-class GPUs: Arm's Mali and
 * Imagination's PowerVR ("img-tec" in Chromium, the Pixel 10's GPU).
 */
const MOBILE_VENDORS = new Set(['arm', 'img-tec', 'imagination']);
/** Phone GPU vendors that also make laptop GPUs (Windows on Snapdragon): mobile off Windows. */
const PHONE_VENDORS = new Set(['qualcomm', 'samsung']);

/**
 * `vendor`: the adapter's vendor; `userAgent` and `mobile` (navigator.userAgentData.mobile, or the
 * page's own check for an iPad, which names itself a Mac): the browser's words for the device. A
 * Mac (vendor "apple", a Macintosh user agent, no touch screen) is never paced. A phone or tablet
 * in "desktop site" mode still is, by its GPU.
 */
export function pacedByDefault(vendor: string, userAgent: string, mobile?: boolean): boolean {
	if (mobile) return true;
	if (/Android|iPhone|iPad|iPod|Mobile/i.test(userAgent)) return true;
	const v = vendor.toLowerCase();
	return MOBILE_VENDORS.has(v) || (PHONE_VENDORS.has(v) && !/Windows/i.test(userAgent));
}

/** In the page: an iPad, which names itself a Mac but has a touch screen (Macs have none). */
export function isIpad(): boolean {
	if (typeof navigator === 'undefined') return false;
	return /Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1;
}

/** The device as the browser describes it (a worker's navigator too); empty outside a browser. */
export function browserDevice(): { userAgent: string; mobile?: boolean } {
	if (typeof navigator === 'undefined') return { userAgent: '' };
	const data = (navigator as Navigator & { userAgentData?: { mobile?: boolean } }).userAgentData;
	return { userAgent: navigator.userAgent ?? '', mobile: data?.mobile };
}
