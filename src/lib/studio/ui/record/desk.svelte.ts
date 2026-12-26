// What the parts of the Record tab share: what is about to be recorded and where, the recording
// under way, and which take is open to be worked on. One for the page, so that all of it is
// as it was when the tab is shown again.

import { SvelteSet } from 'svelte/reactivity';
import type { Run } from '../../make/jobs';
import type { TabId } from '../../state/address';
import type { Recorded } from '../../state/intake.svelte';
import { studio } from '../../state/studio.svelte';
import { NEW_TRACK, runBeats, trackFor } from './takes';

/**
 * idle; opening: the browser asks for the microphone; counting: the clicks before it; coming: the
 * song plays up to where it begins; recording; storing: it is written down.
 */
export type Phase = 'idle' | 'opening' | 'counting' | 'coming' | 'recording' | 'storing';

/** What is recorded now. */
export interface Punch {
	run: Run | null;
	/** Quarter notes from the song's start; `to` null: until it is stopped. */
	from: number;
	to: number | null;
	trackId: string | null;
	/** Over and over, a take each round. */
	loop: boolean;
}

class RecordDesk {
	/** The track chosen for recordings; NEW_TRACK: a new one; null: whichever suits. */
	track = $state<string | null>(null);
	punch = $state.raw<Punch | null>(null);
	/** The recording whose news was put away. */
	seen = $state.raw<Recorded | null>(null);
	/** Clips whose singer may sing on beside them: nobody has to be told again. */
	readonly together = new SvelteSet<string>();
	/** Rounds of the loop begun since it was started. */
	round = $state(1);
	/** The microphone was just allowed for the first time: time to try it before anything counts. */
	trying = $state(false);
	/** The take that is being turned into an AI stem. */
	performing = $state<string | null>(null);
	/** Where somebody was when they asked for that. */
	private from: TabId = 'record';
	/** The dialog that measures the delay. */
	measuring = $state(false);

	readonly phase: Phase = $derived.by(() => {
		const { intake, transport } = studio;
		if (intake.recording === 'opening' || intake.recording === 'storing') return intake.recording;
		if (intake.recording !== 'recording') return 'idle';
		if (transport.state !== 'playing') return 'counting';
		return this.punch && transport.at < this.punch.from - 0.02 ? 'coming' : 'recording';
	});
	/** From the first click until it is stopped. */
	readonly live = $derived(
		this.phase === 'counting' || this.phase === 'coming' || this.phase === 'recording'
	);

	/** Where the next recording goes; null: a track of its own. */
	readonly trackId = $derived(
		trackFor(studio.project, this.track, studio.intake.last?.trackId ?? null)
	);

	/** The big key: begins, or ends and keeps. */
	async toggle(): Promise<void> {
		if (this.live) return void (await studio.intake.stop());
		if (this.phase !== 'idle' || !studio.canEdit || studio.intake.unstored) return;
		if (studio.intake.recording === 'closed') {
			const known = studio.setup.values.input.deviceId !== '';
			if (!(await studio.intake.open())) return;
			if (!known) {
				this.trying = true;
				return;
			}
		}
		await this.begin();
	}

	private async begin(): Promise<void> {
		const { transport, view, project } = studio;
		const { run } = view;
		// from the playhead there is no round to go
		if (!run && transport.loop !== 'off') transport.setLoop('off');
		const loop = transport.loop !== 'off';
		const range = run ? runBeats(project, run) : { from: transport.player.beat, to: null };
		this.trying = false;
		this.round = 1;
		this.punch = { run, ...range, trackId: this.trackId, loop };
		const { trackId } = this;
		await studio.intake.record({ trackId, ...(run ? { run } : { from: range.from }) });
	}

	/** From a take to an AI stem, asked for in any tab; leave() leads back there. */
	perform(takeId: string) {
		this.from = studio.view.tab;
		this.performing = takeId;
		studio.view.setTab('record');
	}
	leave() {
		this.performing = null;
		studio.view.setTab(this.from);
	}

	/** The same place again: another take beside this one. */
	again(trackId: string, run: Run | null, at: number) {
		this.track = trackId;
		studio.view.selectRun(run);
		if (!run) studio.transport.seek(at);
		void this.toggle();
	}

	/** Where files go that come in here: to the section that is selected, else to the playhead. */
	get place(): { at?: number } {
		const { run } = studio.view;
		return run ? { at: runBeats(studio.project, run).from } : {};
	}
}

export const desk = new RecordDesk();
export { NEW_TRACK };
