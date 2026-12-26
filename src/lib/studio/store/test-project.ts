// A project with something in every field, for the store's tests.

import { defaultSelection } from '../../ui/settings';
import { defaultRequest } from '../../yue2/request';
import { newId, PROJECT_VERSION, type Asset, type Project } from '../model';

/** `sounds`: what its song and its takes play, the song's first. */
export function testProject(sounds: Asset[] = [], over: Partial<Project> = {}): Project {
	const asset = (n: number) => sounds[n]?.id ?? newId();
	const songId = newId();
	const sectionId = newId();
	const takeId = newId();
	const fit = () => ({ offset: 0.0421, rate: 1.0125, confidence: 0.75 });
	const sections: Project['sections'] = [
		{
			id: sectionId,
			kind: 'verse',
			bars: 2,
			chords: [
				{ chord: 'Am', beats: 4 },
				{ chord: '', beats: 4 }
			],
			lyrics: 'Rain on the år roof\nкрапля',
			melody: [{ start: 0.5, length: 1.25, pitch: 60, velocity: 0.8 }],
			strength: { style: 2, lyrics: 3 }
		},
		{
			id: newId(),
			kind: 'pre-chorus',
			bars: 4,
			chords: [],
			lyrics: '',
			melody: [],
			strength: null
		}
	];
	return {
		version: PROJECT_VERSION,
		id: newId(),
		name: 'Night train',
		createdAt: 1_798_000_000_000,
		modifiedAt: 1_798_000_100_000,
		tempo: 98.5,
		meter: { beats: 6, unit: 8 },
		key: 'F#m',
		style: 'indie folk, warm male vocal',
		strength: { style: 2.4, lyrics: 1.6 },
		sections,
		tracks: [
			{
				id: newId(),
				name: 'Vocals',
				kind: 'vocals',
				style: 'solo voice',
				clips: [
					{
						id: newId(),
						sectionId,
						start: -0.25,
						length: 6,
						takes: [
							{
								id: takeId,
								createdAt: 1_798_000_050_000,
								origin: { type: 'split', songId },
								assetId: asset(1),
								from: 1.5,
								fit: fit(),
								notes: [],
								madeFor: '1abc',
								kept: true
							},
							{
								id: newId(),
								createdAt: 1_798_000_060_000,
								origin: { type: 'recording', latency: 0.021 },
								assetId: asset(2),
								from: 0,
								fit: null,
								notes: [{ start: 0, length: 1, pitch: 57, velocity: 1 }],
								madeFor: null,
								kept: false
							}
						],
						active: takeId,
						gain: -3.5,
						fadeIn: 0.01,
						fadeOut: 0.02
					}
				],
				level: -6,
				pan: -0.3,
				mute: false,
				solo: true
			},
			{
				id: newId(),
				name: 'Bass',
				kind: 'bass',
				style: '',
				clips: [
					{
						id: newId(),
						sectionId: null,
						start: 12,
						length: 4,
						takes: [
							{
								id: newId(),
								createdAt: 1_798_000_070_000,
								origin: { type: 'midi', name: 'bass.mid', instrument: 'bass' },
								assetId: null,
								from: 0,
								fit: null,
								notes: [{ start: 0, length: 2, pitch: 33, velocity: 0.5 }],
								madeFor: null,
								kept: false
							}
						],
						active: null,
						gain: 0,
						fadeIn: 0,
						fadeOut: 0
					}
				],
				level: 0,
				pan: 0,
				mute: true,
				solo: false
			}
		],
		songs: [
			{
				id: songId,
				createdAt: 1_798_000_040_000,
				kind: 'band',
				selection: { ...defaultSelection(), decoder: 'map-vae' },
				request: { ...defaultRequest(), style: 'folk', lyrics: '[Verse]\nla', lmSeed: 7, seed: 9 },
				abcIds: [1, 2, 3],
				tokens: [0, 32767, 12],
				latents: true,
				assetId: asset(0),
				fit: fit(),
				sections: structuredClone(sections),
				parentId: null,
				outcome: { share: 0.875, heard: 0.5, slip: -0.0625 }
			}
		],
		assets: sounds,
		masterLevel: -1,
		...over
	};
}

/** Noise in [-peak, peak], the same for the same seed. */
export function noise(length: number, seed = 1, peak = 1): Float32Array<ArrayBuffer> {
	let s = seed;
	return Float32Array.from({ length }, () => {
		s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
		return ((s / 2 ** 32) * 2 - 1) * peak;
	});
}
