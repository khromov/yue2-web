// Whether the engine runs paced (Gpu.paced) unless told otherwise: on phones and tablets. Their
// GPU also draws the screen, and many cannot pause a long compute job to draw a frame: unpaced,
// a song can freeze the display for minutes (a Pixel 10 Pro's stayed frozen until a reboot).

/** GPU vendors, as WebGPU adapters name them, that make only mobile-class GPUs. */
const MOBILE_VENDORS = new Set(['arm', 'imagination']);

/**
 * `vendor`: the adapter's vendor; `userAgent` and `mobile` (navigator.userAgentData.mobile, where
 * the browser has it): the browser's own words for the device.
 */
export function pacedByDefault(vendor: string, userAgent: string, mobile?: boolean): boolean {
	if (mobile) return true;
	if (/Android|iPhone|iPad|iPod|Mobile/i.test(userAgent)) return true;
	return MOBILE_VENDORS.has(vendor.toLowerCase());
}

/** The device as the browser describes it (a worker's navigator too); empty outside a browser. */
export function browserDevice(): { userAgent: string; mobile?: boolean } {
	if (typeof navigator === 'undefined') return { userAgent: '' };
	const data = (navigator as Navigator & { userAgentData?: { mobile?: boolean } }).userAgentData;
	return { userAgent: navigator.userAgent ?? '', mobile: data?.mobile };
}
