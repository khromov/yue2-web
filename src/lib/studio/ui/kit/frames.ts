// One animation loop for everything that moves with the music (meters, clocks, playheads): it runs
// only while somebody listens, and everything drawn in a frame is of the same moment.

type Listener = (seconds: number) => void;

const listeners = new Set<Listener>();
let request = 0;

function frame(ms: number) {
	request = requestAnimationFrame(frame);
	for (const l of [...listeners]) l(ms / 1000);
}

/** Calls `listener` before every frame, with a time in seconds, until the returned function is. */
export function onFrame(listener: Listener): () => void {
	// a wrapper of its own, so that one function can listen twice
	const l: Listener = (s) => listener(s);
	listeners.add(l);
	if (!request) request = requestAnimationFrame(frame);
	return () => {
		listeners.delete(l);
		if (listeners.size) return;
		cancelAnimationFrame(request);
		request = 0;
	};
}
