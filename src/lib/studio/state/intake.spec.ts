import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AudioHost } from '../audio/context';
import { MOST_NOTES, writeMidiFile } from '../audio/midi';
import { stubWorklets, TestContext } from '../audio/test-context';
import { source } from '../audio/test-project';
import { setTempo } from '../make/sections';
import { addTrack, newTrack } from '../make/takes';
import { testSection, testSong } from '../make/test-tools';
import type { Asset, Project } from '../model';
import { StorageFullError } from '../store/errors';
import { StudioDocument } from './document.svelte';
import { errorText } from './texts';
import { Intake } from './intake.svelte';
import { Setup } from './setup.svelte';
import { Transport } from './transport.svelte';
import { Tunes } from './tunes.svelte';
import { View } from './view.svelte';

/** 2 bars each at 100: they begin at beats 0, 8 and 16; a beat is 0.6 s. */
const sections = [testSection('verse', 2), testSection('chorus', 2), testSection('outro', 2)];

let inputs: Record<string, { ended?: () => void; live: boolean }> = {};
let refuse: string | null = null;

beforeEach(async () => {
	vi.useFakeTimers();
	inputs = {};
	refuse = null;
	await stubWorklets();
	const getUserMedia = (c: { audio: { deviceId?: { exact: string } } }) => {
		const wanted = c.audio.deviceId?.exact;
		if (refuse) return Promise.reject(new DOMException('', refuse));
		if (wanted === 'unplugged') return Promise.reject(new DOMException('', 'OverconstrainedError'));
		const deviceId = wanted ?? 'built-in';
		const input: { ended?: () => void; live: boolean } = { live: true };
		inputs[deviceId] = input;
		const one = {
			label: 'Microphone',
			getSettings: () => ({ deviceId, latency: 0.01 }),
			addEventListener: (_: string, f: () => void) => (input.ended = f),
			stop: () => (input.live = false)
		};
		return Promise.resolve({ getTracks: () => [one], getAudioTracks: () => [one] });
	};
	const enumerateDevices = () =>
		Promise.resolve([{ kind: 'audioinput', deviceId: 'built-in', label: 'Microphone' }]);
	vi.stubGlobal('navigator', { mediaDevices: { getUserMedia, enumerateDevices } });
});
afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

function rig(p: Project = testSong(sections)) {
	const ctx = new TestContext();
	const host = {
		open: () => Promise.resolve(ctx.asContext),
		use: () => () => {},
		output: () =>
			Promise.resolve({ input: ctx.destination, delay: 0, onGain: null, close: () => {} })
	} as unknown as AudioHost;
	const doc = new StudioDocument();
	const setup = new Setup();
	const written: { asset: Asset; planar: Float32Array }[] = [];
	const store = {
		readSound: () => Promise.reject(new Error('not used')),
		writeSound: (planar: Float32Array, channels: 1 | 2) => {
			const frames = planar.length / channels;
			const id = `sound${written.length}`;
			const asset: Asset = { id, sampleRate: 48000, channels, frames, scale: 1, bytes: 0 };
			written.push({ asset, planar });
			return Promise.resolve(asset);
		}
	};
	const transport = new Transport(doc, setup, new View(doc), new Tunes(doc), source, store, {
		host
	});
	const onValue = vi.fn();
	const intake = new Intake({ doc, setup, transport, sounds: store, host, onValue });
	doc.showUnsaved(p);
	/** Leaves the page that shows the microphone. */
	const leave = intake.show();
	/** Runs the clock until it is done, 0.2 s at least. */
	const during = async <T>(work: Promise<T>, seconds = 0.4): Promise<T> => {
		await ctx.run(seconds);
		return work;
	};
	return { ctx, doc, setup, transport, intake, leave, written, sounds: store, onValue, during };
}

/** What is asked for now is answered when the function it gives is called; what is asked for later at once. */
function holdAnswer(): () => void {
	const { mediaDevices } = navigator;
	const ask = mediaDevices.getUserMedia.bind(mediaDevices);
	let answer!: () => void;
	const wait = new Promise<void>((done) => (answer = done));
	mediaDevices.getUserMedia = async (o) => {
		mediaDevices.getUserMedia = ask;
		await wait;
		return ask(o);
	};
	return answer;
}

describe('the microphone', () => {
	it('is opened when asked for, remembered, and let go', async () => {
		const { intake, setup, during } = rig();
		const opening = intake.open();
		expect(intake.recording).toBe('opening');
		expect(await during(opening)).toBe(true);
		expect([intake.recording, intake.input?.label]).toEqual(['armed', 'Microphone']);
		expect(setup.values.input.deviceId).toBe('built-in');
		expect(intake.inputs.length).toBe(1);
		intake.close();
		expect([intake.recording, inputs['built-in'].live]).toEqual(['closed', false]);
	});

	it('is another one when the last one is not there any more', async () => {
		const { intake, during } = rig();
		expect(await during(intake.open('unplugged'))).toBe(true);
		expect(intake.input?.deviceId).toBe('built-in');
	});

	it('is the one asked for last, also when the one before it turns out not to be there', async () => {
		const { intake, during } = rig();
		const answer = holdAnswer();
		const first = intake.open('unplugged');
		await during(Promise.resolve());
		expect(await during(intake.open('usb'))).toBe(true);
		answer();
		expect(await during(first)).toBe(false);
		expect([intake.recording, intake.input?.deviceId]).toEqual(['armed', 'usb']);
		expect([intake.problem, inputs['usb'].live]).toEqual([null, true]);
	});

	it('says why there is none', async () => {
		const { intake, during } = rig();
		refuse = 'NotAllowedError';
		expect(await during(intake.open())).toBe(false);
		expect([intake.recording, intake.problem?.code]).toEqual(['closed', 'mic-denied']);
		refuse = null;
		expect(await during(intake.open())).toBe(true);
		expect(intake.problem).toBe(null);
	});

	it('keeps the delay set for it, and guesses for others', async () => {
		const { intake, during } = rig();
		await during(intake.open());
		expect(intake.calibrated).toBe(false);
		const guess = intake.latency;
		intake.setLatency(0.05);
		expect([intake.calibrated, intake.latency]).toEqual([true, 0.05]);
		await during(intake.open('other'));
		expect([intake.calibrated, intake.latency]).toEqual([false, guess]);
		await during(intake.open('built-in'));
		expect(intake.latency).toBe(0.05);
		intake.setLatency(null);
		expect(intake.latency).toBe(guess);
	});
});

describe('no page that shows it, no microphone', () => {
	const isLive = () => inputs['built-in'].live;

	it('also when it is allowed only after the page was left', async () => {
		const { intake, leave, during } = rig();
		await during(intake.open());
		leave();
		expect([intake.recording, isLive()]).toEqual(['closed', false]);
		const back = intake.show();
		const allow = holdAnswer();
		const opening = intake.open();
		await during(Promise.resolve());
		expect(intake.recording).toBe('opening');
		back();
		allow();
		expect(await during(opening)).toBe(false);
		expect([intake.recording, intake.input, isLive()]).toEqual(['closed', null, false]);
	});

	it('nor any other, when the one used last turns out not to be there after that', async () => {
		const { intake, leave, during } = rig();
		const answer = holdAnswer();
		const opening = intake.open('unplugged');
		await during(Promise.resolve());
		leave();
		answer();
		expect(await during(opening)).toBe(false);
		expect([intake.recording, intake.problem, inputs]).toEqual(['closed', null, {}]);
	});

	it('nor after a recording that the song did not start for', async () => {
		const { intake, transport, leave, during } = rig();
		await during(intake.open());
		let fail!: (e: Error) => void;
		vi.spyOn(transport.player, 'play').mockReturnValueOnce(new Promise((_, no) => (fail = no)));
		const recording = intake.record({ from: 0 });
		await during(Promise.resolve());
		leave();
		expect([intake.recording, isLive()]).toEqual(['recording', true]);
		fail(new Error('The browser did not let the sound start.'));
		expect(await during(recording)).toBe(false);
		expect([intake.recording, isLive()]).toEqual(['closed', false]);
		expect(intake.problem?.code).toBe('no-sound');
	});

	it('nor is it said to be on when it was let go before the song did not start', async () => {
		const { intake, transport, during } = rig();
		await during(intake.open());
		let fail!: (e: Error) => void;
		vi.spyOn(transport.player, 'play').mockReturnValueOnce(new Promise((_, no) => (fail = no)));
		const recording = intake.record({ from: 0 });
		intake.close();
		await during(Promise.resolve(), 1);
		fail(new Error('The browser did not let the sound start.'));
		expect(await during(recording)).toBe(false);
		expect([intake.recording, isLive()]).toEqual(['closed', false]);
	});

	it('but for a recording under way, which is kept and takes it along', async () => {
		const { ctx, doc, intake, setup, leave, during } = rig();
		setup.set({ countIn: 0 });
		await during(intake.open());
		await during(intake.record({ run: { first: 0, last: 0 } }));
		leave();
		await ctx.run(1);
		expect([intake.recording, isLive()]).toEqual(['recording', true]);
		// its last bar is over
		await ctx.run(5);
		expect([intake.recording, isLive()]).toEqual(['closed', false]);
		expect(doc.project.tracks[0].clips.length).toBe(1);
	});

	it('nor when it was another page that was left last', async () => {
		const { ctx, intake, setup, leave, during } = rig();
		setup.set({ countIn: 0 });
		await during(intake.open());
		await during(intake.record({ from: 0 }));
		leave();
		const settings = intake.show();
		await ctx.run(1);
		await during(intake.stop(), 1);
		expect([intake.recording, isLive()]).toEqual(['armed', true]);
		settings();
		expect([intake.recording, isLive()]).toEqual(['closed', false]);
	});

	it('and what is being written down when it is let go is kept', async () => {
		const { ctx, doc, intake, setup, during } = rig();
		setup.set({ countIn: 0 });
		await during(intake.open());
		await during(intake.record({ from: 0 }));
		await ctx.run(1);
		const stopping = intake.stop();
		intake.close();
		expect(await during(stopping, 1)).not.toBe(null);
		expect([intake.recording, isLive()]).toEqual(['closed', false]);
		expect(doc.project.tracks[0].clips.length).toBe(1);
	});
});

describe('a recording', () => {
	it('of sections ends with them by itself, and undo takes it out of the song but never away', async () => {
		const { ctx, doc, intake, setup, written, onValue, during } = rig();
		setup.set({ countIn: 1 });
		await during(intake.open());
		expect(await during(intake.record({ run: { first: 1, last: 1 } }))).toBe(true);
		expect(intake.recording).toBe('recording');
		// a bar counted in, two bars, and what is still on its way
		await ctx.run(2.4 + 4.8 + 1);
		expect([intake.recording, intake.problem]).toEqual(['armed', null]);
		const [track] = doc.project.tracks;
		expect([track.kind, track.clips.length]).toEqual(['recording', 1]);
		const [clip] = track.clips;
		expect(clip).toMatchObject({ sectionId: sections[1].id, start: 0, length: 8 });
		const [take] = clip.takes;
		expect(take.assetId).toBe(written[0].asset.id);
		// the count-in and the delay are in the sound before it
		expect(take.from).toBeGreaterThan(2.4);
		expect(take.from).toBeLessThan(2.7);
		expect(intake.last).toMatchObject({ trackId: track.id, clipIds: [clip.id], tooLoud: false });
		expect(onValue).toHaveBeenCalled();
		expect(doc.undoLabel).toBe('record');
		const recordings = () => doc.project.tracks.flatMap((t) => t.clips);
		doc.undo();
		expect(recordings()).toEqual([{ ...clip, active: null }]);
		// the next edit empties redo, and it is there all the same
		doc.edit('name', (p) => ({ ...p, name: 'Edited' }));
		expect([doc.redoLabel, recordings()]).toEqual([null, [{ ...clip, active: null }]]);
	});

	it('comes through when what it was sung to is undone: its track, and its section', async () => {
		const { ctx, doc, intake, setup, during } = rig();
		setup.set({ countIn: 0 });
		const track = { ...newTrack('vocals', ''), name: 'Mine' };
		const added = testSection('verse', 2);
		doc.edit('section.add', (p) => ({ ...p, sections: [added, ...p.sections] }));
		doc.edit('track.add', (p) => addTrack(p, track));
		await during(intake.open());
		await during(intake.record({ trackId: track.id, run: { first: 0, last: 0 } }));
		await ctx.run(4.8 + 1);
		const sung = doc.project.tracks[0].clips[0].takes[0];
		while (doc.undoLabel) doc.undo();
		expect(doc.project.sections.some((s) => s.id === added.id)).toBe(false);
		// where it was sung, on the track it was sung to, and not heard
		expect(doc.project.tracks).toMatchObject([
			{ id: track.id, name: 'Mine', clips: [{ sectionId: null, start: 0, active: null }] }
		]);
		expect(doc.project.tracks[0].clips[0].takes[0]).toMatchObject({ assetId: sung.assetId });
	});

	it('over a loop is a take for each time round, on the track asked for', async () => {
		const { ctx, doc, intake, setup, transport, during } = rig();
		setup.set({ countIn: 0 });
		doc.edit('track.add', (p) => ({
			...p,
			tracks: [
				{
					id: 'voice',
					name: '',
					kind: 'vocals',
					style: '',
					clips: [],
					level: 0,
					pan: 0,
					mute: false,
					solo: false
				}
			]
		}));
		await during(intake.open());
		transport.setLoop('song');
		await during(intake.record({ trackId: 'voice', run: { first: 1, last: 1 } }));
		expect(transport.loopRange).toEqual({ from: 8, to: 16 });
		await ctx.run(4.8 * 2 + 1);
		const placed = await during(intake.stop(), 1);
		expect(placed!.takeIds.length).toBe(3);
		const { clips } = doc.project.tracks[0];
		expect(clips.length).toBe(1);
		expect(clips[0].takes.length).toBe(3);
		// the third is where it was stopped: the last whole one is heard
		expect(clips[0].active).toBe(placed!.takeIds[1]);
		expect(doc.undoLabel).toBe('record');
		// a second recording is a step of its own
		await during(intake.record({ trackId: 'voice', run: { first: 2, last: 2 } }));
		await ctx.run(2);
		await during(intake.stop(), 1);
		doc.undo();
		const actives = doc.project.tracks[0].clips.map((c) => c.active);
		expect(actives).toEqual([placed!.takeIds[1], null]);
	});

	it('that was stopped before it began is none, and one that is thrown away leaves nothing', async () => {
		const { ctx, doc, intake, setup, written, during } = rig();
		await during(intake.open());
		await during(intake.record({ from: 0 }), 0.3);
		// in the clicks before it nobody expects anything to be kept
		expect(await during(intake.stop(), 1)).toBe(null);
		expect([intake.problem, intake.recording]).toEqual([null, 'armed']);
		setup.set({ countIn: 0, preRoll: 1 });
		await during(intake.record({ from: 8 }), 0.5);
		expect(await during(intake.stop(), 1)).toBe(null);
		expect([intake.problem?.code, intake.recording]).toEqual(['nothing-recorded', 'armed']);
		setup.set({ countIn: 1, preRoll: 0 });
		await during(intake.record({ from: 0 }));
		await ctx.run(4);
		await during(intake.discard(), 1);
		expect([doc.project.tracks.length, written.length, intake.recording]).toEqual([0, 0, 'armed']);
	});

	it('ends, and is kept, when the song is stopped by somebody else', async () => {
		const { ctx, doc, intake, transport, during } = rig();
		await during(intake.open());
		await during(intake.record({ from: 0 }));
		await ctx.run(5);
		transport.player.stop();
		await ctx.run(1);
		expect([intake.recording, intake.problem]).toEqual(['armed', null]);
		expect(doc.project.tracks[0].clips.length).toBe(1);
	});

	it('stopped by somebody else in the clicks before it is none, and no error', async () => {
		const { ctx, doc, intake, setup, transport, during } = rig();
		setup.set({ countIn: 2, preRoll: 1 });
		await during(intake.open());
		await during(intake.record({ from: 8 }));
		expect(transport.state).toBe('counting');
		transport.player.stop();
		await ctx.run(1);
		expect([intake.recording, intake.problem]).toEqual(['armed', null]);
		expect(doc.project.tracks).toEqual([]);
		// where it was to begin, not where the bars before it do
		expect(transport.at).toBe(8);
	});

	it('leaves the song where it began, once', async () => {
		const { ctx, intake, setup, transport, during } = rig();
		setup.set({ countIn: 0, preRoll: 0 });
		await during(intake.open());
		await during(intake.record({ from: 8 }));
		await ctx.run(1);
		await during(intake.stop(), 1);
		expect(transport.at).toBe(8);
	});

	it('is kept as far as it went when the microphone is unplugged', async () => {
		const { ctx, doc, intake, during } = rig();
		await during(intake.open());
		await during(intake.record({ from: 0 }));
		await ctx.run(5);
		inputs['built-in'].ended!();
		await ctx.run(1.5);
		expect([intake.recording, intake.problem?.code]).toEqual(['closed', 'mic-lost']);
		expect(doc.project.tracks[0].clips.length).toBe(1);
	});
});

describe('a recording there is no room for', () => {
	/** Two whole rounds of the chorus and some of a third, and no room for them. */
	async function full() {
		const all = rig();
		const { ctx, intake, setup, transport, sounds, during } = all;
		setup.set({ countIn: 0 });
		await during(intake.open());
		transport.setLoop('song');
		await during(intake.record({ run: { first: 1, last: 1 } }));
		await ctx.run(4.8 * 2 + 1);
		const write = vi.spyOn(sounds, 'writeSound').mockRejectedValue(new StorageFullError());
		expect(await during(intake.stop(), 1)).toBe(null);
		expect(intake.problem?.code).toBe('storage-full');
		return { ...all, makeRoom: () => write.mockRestore() };
	}

	it('stays with all its rounds until there is', async () => {
		const { doc, intake, written, onValue, makeRoom, during } = await full();
		expect(intake.unstored?.problem.ways).toEqual(['free-space', 'retry']);
		// still none: it is kept all the same
		expect(await during(intake.stop())).toBe(null);
		// and nothing is sung into its place
		expect(await during(intake.record())).toBe(false);
		expect([intake.recording, doc.project.tracks.length]).toEqual(['armed', 0]);
		makeRoom();
		const [placed, same] = await during(Promise.all([intake.stop(), intake.stop()]));
		expect([placed!.takeIds.length, same]).toEqual([3, placed]);
		expect(doc.project.tracks[0].clips[0].takes.map((t) => t.id)).toEqual(placed!.takeIds);
		expect([intake.unstored, intake.problem, intake.last]).toEqual([null, null, placed]);
		expect([written.length, onValue.mock.calls.length]).toEqual([1, 1]);
		expect(await during(intake.record())).toBe(true);
	});

	it('goes with its section and in time, though the song was changed meanwhile', async () => {
		const { doc, intake, makeRoom, during } = await full();
		const [verse, chorus, outro] = doc.project.sections;
		const { from } = intake.unstored!.sound.rounds[0];
		doc.edit('section.move', (p) => ({ ...p, sections: [chorus, verse, outro] }));
		doc.edit('tempo', (p) => setTempo(p, 125));
		makeRoom();
		await during(intake.stop());
		const [clip] = doc.project.tracks[0].clips;
		expect([clip.sectionId, clip.start, clip.length]).toEqual([chorus.id, 0, 8]);
		// sung at 100, it plays a quarter faster from the same place of its sound
		const { fit, ...take } = clip.takes[0];
		expect(fit).toEqual({ offset: 0, rate: 1.25, confidence: 1 });
		expect(take.from * fit!.rate).toBeCloseTo(from, 9);
	});

	it('is a file to save, all of it', async () => {
		const { intake, makeRoom, during } = await full();
		const { frames } = intake.unstored!.sound;
		const file = intake.asFile()!;
		expect([file.type, file.size]).toEqual(['audio/wav', 44 + frames * 3]);
		// which is no way to have it in the song
		expect(intake.unstored).not.toBe(null);
		makeRoom();
		await during(intake.stop());
		expect(intake.asFile()).toBe(null);
	});
});

describe('files', () => {
	const file = (bytes: Uint8Array<ArrayBuffer> | string, name: string) => new File([bytes], name);

	it('of sound come in at the bar where the song stands', async () => {
		const { doc, intake, transport, written } = rig();
		const sides = [0.1, 0.2].map((v) => new Float32Array(48000 * 3).fill(v));
		vi.stubGlobal(
			'OfflineAudioContext',
			class {
				decodeAudioData = () =>
					Promise.resolve({
						length: sides[0].length,
						duration: 3,
						numberOfChannels: 2,
						getChannelData: (c: number) => sides[c]
					});
			}
		);
		transport.seek(9.7);
		const placed = await intake.importSound(file('RIFF', 'My loop.wav'));
		expect([intake.problem, intake.reading]).toEqual([null, false]);
		const [track] = doc.project.tracks;
		expect([track.name, track.id]).toEqual(['My loop', placed!.trackId]);
		// 3 s are 5 beats, from beat 8 on
		expect(track.clips[0]).toMatchObject({ sectionId: sections[1].id, start: 0, length: 5 });
		expect([written[0].asset.channels, written[0].planar.length]).toEqual([2, 48000 * 6]);
		expect(doc.undoLabel).toBe('import');
	});

	it('that are no sound say so', async () => {
		const { doc, intake } = rig();
		vi.stubGlobal(
			'OfflineAudioContext',
			class {
				decodeAudioData = () => Promise.reject(new Error('Unable to decode'));
			}
		);
		expect(await intake.importSound(file('text', 'a.txt'))).toBe(null);
		expect(intake.problem).toMatchObject({ code: 'not-audio', detail: 'Unable to decode' });
		expect(doc.project.tracks).toEqual([]);
	});

	it('longer than can be held say how long they may be, and which it was', async () => {
		const { doc, intake } = rig();
		vi.stubGlobal(
			'OfflineAudioContext',
			class {
				decodeAudioData = () => Promise.resolve({ length: 1, duration: 21 * 60 });
			}
		);
		expect(await intake.importSound(file('RIFF', 'long21.wav'))).toBe(null);
		expect(errorText(intake.problem!)).toBe(
			'long21.wav: longer than 20 minutes, the most that can be brought in. Cut it into parts first.'
		);
		expect(doc.project.tracks).toEqual([]);
	});

	it('of MIDI are looked at first and put in as chosen', async () => {
		const { doc, intake } = rig();
		const note = (start: number, pitch: number) => ({ start, length: 1, pitch, velocity: 0.8 });
		const bytes = await writeMidiFile({
			tempo: 120,
			meter: { beats: 4, unit: 4 },
			parts: [
				{ name: 'Tune', notes: [note(0, 72), note(9, 74)], instrument: 'lead' },
				{ name: 'Bass', notes: [note(0, 40)], instrument: 'bass' }
			]
		});
		const midi = await intake.readMidi(file(new Uint8Array(bytes), 'song.mid'));
		expect(midi!.tracks.map((t) => t.name)).toEqual(['Tune', 'Bass']);
		intake.importMidi(midi!, [
			{ track: 0, to: 'tune' },
			{ track: 1, to: 'track' }
		]);
		expect(doc.project.sections.map((s) => s.melody.map((n) => [n.start, n.pitch]))).toEqual([
			[[0, 72]],
			[[1, 74]],
			[]
		]);
		expect(doc.project.tracks.map((t) => [t.kind, t.name])).toEqual([['bass', 'Bass']]);
		expect(await intake.readMidi(file('no', 'x.mid'))).toBe(null);
		expect(intake.problem?.code).toBe('not-midi');
	});

	it('of MIDI with more notes than are taken are not called damaged', async () => {
		const { intake } = rig();
		const hit = [0, 0x90, 60, 100, 1, 0x80, 60, 0];
		const track = new Uint8Array(hit.length * (MOST_NOTES + 1) + 4);
		for (let i = 0; i <= MOST_NOTES; i++) track.set(hit, i * hit.length);
		track.set([0, 0xff, 0x2f, 0], track.length - 4);
		const head = [...'MThd', 0, 0, 0, 6, 0, 0, 0, 1, 1, 224, ...'MTrk'];
		const bytes = head.map((x) => (typeof x === 'string' ? x.charCodeAt(0) : x));
		const size = new Uint8Array(4);
		new DataView(size.buffer).setUint32(0, track.length);
		const all = new Uint8Array([...bytes, ...size, ...track]);
		expect(await intake.readMidi(file(all, 'black.mid'))).toBe(null);
		expect(intake.problem).toMatchObject({ code: 'too-many-notes', about: 'black.mid' });
	});
});
