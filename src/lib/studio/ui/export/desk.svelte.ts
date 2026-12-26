// What the Export tab holds on to while another one is shown: the choices, what is being made and
// what was, and the player for listening to it. One for the page.

import { exportMix, exportStems, saveFile } from '../../audio/export';
import { exportTexts } from '../../i18n/export';
import { store, stored } from '../../state/page';
import { studio } from '../../state/studio.svelte';
import { packProject } from '../../store/file';
import { toasts } from '../kit/toast-list.svelte';
import { Exporter } from './exporter.svelte';
import { FilePlayer } from './file-player.svelte';
import { readChoices, USUAL, type Choices } from './kinds';
import { measureFile } from './measure';
import type { Part } from './parts';
import { filesIn } from './zip-files';

const KEY = 'yue2.studio.export.v1';
const { t } = exportTexts;

class Desk {
	choices = $state.raw<Choices>(USUAL);
	/** Not kept from one visit to the next: a whole song is what is wanted nearly always. */
	part = $state<Part>('song');
	private read = false;

	/** What was chosen last time; in the browser. */
	open() {
		if (this.read) return;
		this.read = true;
		this.choices = readChoices(stored(KEY));
	}

	choose(change: Partial<Choices>) {
		this.choices = { ...this.choices, ...change };
		store(KEY, JSON.stringify(this.choices));
	}
}

export const desk = new Desk();

export const exporter = new Exporter({
	source: { read: (...a) => studio.source.read(...a) },
	mix: exportMix,
	stems: exportStems,
	filesIn,
	measure: measureFile,
	pack: packProject,
	save: saveFile,
	onDone: (made) => {
		if (studio.view.tab === 'export') return;
		toasts.show({
			key: 'export',
			tone: made ? 'news' : 'error',
			text: () => t(made ? (made.kind === 'mix' ? 'news.mix' : 'news.stems') : 'news.failed'),
			action: { label: () => t('news.open'), run: () => studio.view.setTab('export') }
		});
	}
});

export const player = new FilePlayer(() => {
	const { transport } = studio;
	if (transport.playing) transport.stop();
	transport.stopPreview();
});
