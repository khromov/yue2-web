// One question at a time before something goes for good. Confirm.svelte shows it.

export interface Question {
	title: string;
	text: string;
	/** On the key that does it: "Delete". */
	yes: string;
	/** On the one that doesn't, when it is more than "Cancel". */
	no?: string;
}

export class Asking {
	/** The last one asked, which stays readable while the dialog closes. */
	question = $state.raw<Question>({ title: '', text: '', yes: '' });
	open = $state(false);
	private answer: ((yes: boolean) => void) | null = null;

	ask(question: Question): Promise<boolean> {
		this.reply(false);
		this.question = question;
		this.open = true;
		return new Promise((resolve) => (this.answer = resolve));
	}

	reply(yes: boolean) {
		this.open = false;
		this.answer?.(yes);
		this.answer = null;
	}
}

export const asking = new Asking();
