// Server-sent events read from a fetch() response body (EventSource can't send headers or be
// told how long to wait): the page's event streams of a job (client.ts) and the cloud backend's
// end of the tunnel (tunnel-client.ts).

export interface SseMessage {
	/** The message's `id:` field, as a number (NaN if it isn't one). */
	id?: number;
	/** Its `data:` lines, joined by newlines. */
	data: string;
}

/** The messages of an event stream. `onChunk` runs on every chunk received, comments included. */
export async function* readEvents(
	body: ReadableStream<Uint8Array>,
	onChunk: () => void = () => {}
): AsyncGenerator<SseMessage> {
	const reader = body.getReader();
	const text = new TextDecoder();
	let buf = '';
	try {
		for (;;) {
			const { done, value } = await reader.read();
			if (done) return;
			onChunk();
			buf += text.decode(value, { stream: true });
			let end: number;
			while ((end = buf.indexOf('\n\n')) >= 0) {
				const block = buf.slice(0, end);
				buf = buf.slice(end + 2);
				let id: number | undefined;
				const data: string[] = [];
				for (const line of block.split('\n')) {
					if (line.startsWith('data:')) data.push(line.slice(line[5] === ' ' ? 6 : 5));
					else if (line.startsWith('id:')) id = Number(line.slice(3).trim());
				}
				if (data.length) yield { id, data: data.join('\n') };
			}
		}
	} finally {
		reader.cancel().catch(() => {});
	}
}
