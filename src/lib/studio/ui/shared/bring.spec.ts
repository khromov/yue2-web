// Files on their way in, with a studio around them: whose they are, and in which order they come.

import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { studioTab } from '../../state/test-rig';
import type { Studio } from '../../state/studio.svelte';
import { TestStorage } from '../../store/test-storage';

let studio: Studio;
let shared: typeof import('./bring.svelte');

/** The browser reads every sound file as a second of the same, and takes its time. */
class Decoder {
	decodeAudioData = async () => {
		await new Promise((done) => setTimeout(done, 5));
		const samples = new Float32Array(48000).fill(0.1);
		return { length: 48000, duration: 1, numberOfChannels: 1, getChannelData: () => samples };
	};
}

beforeEach(async () => {
	({ studio } = await studioTab(new TestStorage()));
	vi.stubGlobal('OfflineAudioContext', Decoder);
	vi.doMock('../../state/studio.svelte', () => ({ studio }));
	shared = await import('./bring.svelte');
	vi.doUnmock('../../state/studio.svelte');
});
afterEach(() => {
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

const files = (...names: string[]) => names.map((name) => new File(['sound'], `${name}.wav`));
const asked = () => shared.arrivals.first?.sound?.name;

it('asks how a file fits its own song, and not the one that was opened meanwhile', async () => {
	const { arrivals, bring } = shared;
	const first = studio.project.id;
	await bring(files('drums', 'bass'));
	expect(asked()).toBe('drums.wav');
	await studio.library.create();
	expect(arrivals.first).toBeNull();
	await bring(files('voice'));
	expect(asked()).toBe('voice.wav');
	// it waits there for the song to come back
	await studio.library.open(first);
	arrivals.done(arrivals.first!);
	expect(asked()).toBe('bass.wav');
	// a copy of the song has its sounds, and they are still to be fitted
	await studio.library.saveCopy();
	expect(studio.project.id).not.toBe(first);
	expect(asked()).toBe('bass.wav');
});

it('takes in what is dropped while other files are read, after those', async () => {
	const [some, more] = [shared.bring(files('one', 'two')), shared.bring(files('three', 'four'))];
	expect([(await some).length, (await more).length]).toEqual([2, 2]);
	expect(studio.project.tracks.map((t) => t.name)).toEqual(['one', 'two', 'three', 'four']);
	expect([studio.intake.reading, studio.intake.since]).toEqual([false, Infinity]);
});

it('goes on with the next file after one that can’t be read, and says which', async () => {
	const [bad, tune] = [new File(['no'], 'a.mid'), new File(['no'], 'b.mid')];
	const told: (string | undefined)[] = [];
	const [placed] = await Promise.all([
		shared
			.bring([bad, ...files('voice')])
			.then((all) => (told.push(studio.intake.problem?.about), all)),
		shared.bringTune(tune, 0).then(() => told.push(studio.intake.problem?.about))
	]);
	expect(placed.map((s) => s.name)).toEqual(['voice.wav']);
	expect(told).toEqual(['a.mid', 'b.mid']);
});

it('counts the files that came together, and fits the rest as the first when asked to', async () => {
	const { arrivals, bring } = shared;
	const coming = bring(files('drums', 'bass', 'voice'));
	await vi.waitFor(() => expect(asked()).toBe('drums.wav'));
	expect(arrivals.count).toEqual({ n: 1, of: 3 });
	const choice = {
		kind: 'drums' as const,
		time: 'stretch' as const,
		tempo: 90,
		firstBeat: 0.25,
		key: null,
		cut: false
	};
	const drums = arrivals.first!;
	arrivals.forAll(choice, drums.sound!);
	arrivals.done(drums);
	const sounds = await coming;
	expect(arrivals.first).toBeNull();
	const { tracks, tempo } = studio.project;
	const fitOf = (name: string) => tracks.find((t) => t.name === name)!.clips[0].takes[0].fit;
	for (const name of ['bass', 'voice'])
		expect(fitOf(name)).toEqual({ offset: 0.25, rate: tempo / 90, confidence: 1 });
	// its own dialog has that one
	expect(fitOf('drums')).toBeNull();
	expect(sounds).toHaveLength(3);
	// each as its name says, not as the first
	expect(tracks.map((t) => [t.name, t.kind])).toEqual([
		['voice', 'vocals'],
		['drums', 'drums'],
		['bass', 'bass']
	]);
	// what comes later is asked about again
	await bring(files('keys'));
	expect([asked(), arrivals.count]).toEqual(['keys.wav', { n: 1, of: 1 }]);
});
