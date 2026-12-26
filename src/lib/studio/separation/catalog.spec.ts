import { describe, expect, it } from 'vitest';
import type { PinnedFile } from '../pinned-file';
import { SPLITTERS, SPLITTER_IDS } from './catalog';

/** What an export says of itself: the metadata and the inputs inside the .onnx file. */
interface Says {
	sources: string[];
	segment_samples: number;
	stft_n_fft: number;
	stft_hop_length: number;
	stft_normalized: boolean;
	/** Mirrored at both ends before the transform, and frames dropped there after it. */
	stft_pad_samples?: number;
	stft_frame_trim?: number;
	external_normalization: boolean;
	/** The shape of spec_real: batch, channels, bins, frames. */
	spec: [number, number, number, number];
	/** Whether it has the input `audio` as well. */
	audio: boolean;
}

const SW: Says = {
	sources: ['bass', 'drums', 'other', 'vocals', 'guitar', 'piano'],
	segment_samples: 588800,
	stft_n_fft: 2048,
	stft_hop_length: 512,
	stft_normalized: false,
	external_normalization: false,
	spec: [1, 2, 1025, 1151],
	audio: false
};

/** Read out of the files with Python's onnx, by their sha256: another file needs its own entry. */
const FILES: Record<string, Says> = {
	'742a4f8594a48d6306da303b8b2dd8be2b54389b88557db034408b436effd775': {
		sources: ['drums', 'bass', 'other', 'vocals'],
		segment_samples: 343980,
		stft_n_fft: 4096,
		stft_hop_length: 1024,
		stft_normalized: true,
		stft_pad_samples: 1536,
		stft_frame_trim: 2,
		external_normalization: true,
		spec: [1, 2, 2048, 336],
		audio: true
	},
	'560ef7646b40c0ed4ae958caacba4fcdc17f08649f8fd56034e5895a7e26ecae': SW,
	'09585bc2a70dec895ff8a2dd316314850cce4e620304eb46d6926a4e62d12461': SW
};

const files = SPLITTER_IDS.flatMap((id) => {
	const { file, fileF32 } = SPLITTERS[id];
	return [file, fileF32].filter((f) => f !== null).map((f): [string, PinnedFile] => [id, f]);
});

describe('SPLITTERS', () => {
	it.each(SPLITTER_IDS)('%s is described in full', (id) => {
		const m = SPLITTERS[id];
		expect(m.id).toBe(id);
		// every output has a stem, and what is left over has a place to go
		expect([...m.net.order].sort()).toEqual([...m.stems].sort());
		expect(m.stems).toContain('other');
		expect(m.bytes).toBe(m.file.size);
		for (const f of [m.file, m.fileF32]) {
			if (!f) continue;
			// pinned to a commit and to its content
			expect(f.revision).toMatch(/^[0-9a-f]{40}$/);
			expect(f.sha256).toMatch(/^[0-9a-f]{64}$/);
		}
	});

	it.each(files)('feeds %s as its file wants it (%o)', (id, { sha256 }) => {
		const says = FILES[sha256];
		const trim = says.stft_frame_trim ?? 0;
		expect(SPLITTERS[id as keyof typeof SPLITTERS].net).toEqual({
			order: says.sources,
			segment: says.segment_samples,
			stft: {
				nfft: says.stft_n_fft,
				hop: says.stft_hop_length,
				bins: says.spec[2],
				frames: says.spec[3],
				first: trim * says.stft_hop_length - (says.stft_pad_samples ?? 0),
				scale: says.stft_normalized ? 1 / Math.sqrt(says.stft_n_fft) : 1,
				silentFrames: trim
			},
			waveform: says.audio
		});
		// one flag stands for both in our spec
		expect(says.audio).toBe(says.external_normalization);
	});

	it('says what the weights may be used for, as their authors do', () => {
		expect(SPLITTERS.htdemucs.license).toContain('only usable for research purpose');
		expect(SPLITTERS.htdemucs.license).toContain('provided only for scientific purposes');
		expect(SPLITTERS['bs-roformer-sw'].license).toBe('none stated');
	});
});
