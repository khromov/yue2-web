/** The person asked for less motion: in the browser, when something is about to move. */
export const calm = (): boolean => matchMedia('(prefers-reduced-motion: reduce)').matches;
