// Arrow keys in a row or a column of choices: one stop for Tab, the arrows go round inside.

/**
 * The index a key leads to from `at`, past what can't be chosen; null for another key (or when
 * nothing can be). Left and up go back, right and down on.
 */
export function indexAfterKey(
	key: string,
	at: number,
	count: number,
	disabled: (index: number) => boolean = () => false
): number | null {
	const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[key];
	const [from, by] =
		step !== undefined
			? [at + step, step]
			: key === 'Home'
				? [0, 1]
				: key === 'End'
					? [count - 1, -1]
					: [0, 0];
	if (!by) return null;
	for (let i = 0; i < count; i++) {
		const index = (((from + i * by) % count) + count) % count;
		if (!disabled(index)) return index;
	}
	return null;
}

/** The choice whose words begin with what was typed, from the one after `at` on. */
export function indexTyped(typed: string, at: number, labels: readonly string[]): number | null {
	const text = typed.toLocaleLowerCase();
	// one letter again and again goes through what begins with it; more letters narrow it down
	const first = text.length === 1 ? at + 1 : at;
	for (let i = 0; i < labels.length; i++) {
		const index = (Math.max(0, first) + i) % labels.length;
		if (labels[index].toLocaleLowerCase().startsWith(text)) return index;
	}
	return null;
}
