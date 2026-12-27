/** One thing at a time, in the order asked: opening a project, and putting something into a closed one. */
export class Gate {
	private last: Promise<unknown> = Promise.resolve();

	run<T>(work: () => Promise<T>): Promise<T> {
		const next = this.last.then(work);
		this.last = next.catch(() => {});
		return next;
	}
}
