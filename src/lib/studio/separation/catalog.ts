// The stem splitters: what each gives, where its file lives and what its network expects. Plain
// data, so that the settings can list them without loading anything.
//
// Both files are the ONNX exports of the unblend project (its code is MIT; that says nothing of the
// weights): the network alone, with the transforms before and after it left to us (separate.ts).
// They are fetched from there and never mirrored.

import type { HFFile } from '../../yue2/models';
import type { StemKind } from '../model';
import type { StftSpec } from './stft';

/** The studio's default first. */
export const SPLITTER_IDS = ['bs-roformer-sw', 'htdemucs'] as const;
export type SplitterId = (typeof SPLITTER_IDS)[number];

export interface SplitterFile extends HFFile {
	/** Of the whole file, in hex; checked every time it is loaded. */
	sha256: string;
}

/** What goes into a network and comes out of it. */
export interface NetSpec {
	/** Its outputs, in order. */
	order: StemKind[];
	/** Samples of its one window, at the 44.1 kHz both were trained at. */
	segment: number;
	stft: StftSpec;
	/**
	 * It wants the track at mean 0 and deviation 1, and has a second branch that hears the samples
	 * and answers with samples, to be added to what its spectra give.
	 */
	waveform: boolean;
}

export interface SplitterModel {
	id: SplitterId;
	label: string;
	stems: StemKind[];
	/** Of the download. */
	bytes: number;
	/** The weights' licence in their authors' words, restrictions included, or 'none stated'. */
	license: string;
	homepage: string;
	file: SplitterFile;
	/** For a GPU without 16-bit floats (WebGPU's shader-f16), where `file` can't run on it. */
	fileF32: SplitterFile | null;
	net: NetSpec;
}

const UNBLEND = {
	repo: 'Ryan5453/unblend',
	revision: '6a39938a4d3bf16e243ce826f2b9e76a8a18a4f7'
};

export const SPLITTERS: Record<SplitterId, SplitterModel> = {
	htdemucs: {
		id: 'htdemucs',
		label: 'HTDemucs',
		stems: ['vocals', 'drums', 'bass', 'other'],
		bytes: 85034606,
		// from the README of the homepage, and facebookresearch/demucs issue 327
		license:
			'not clear. Its author: “The license of the weights is not clear: MusDB contains some data ' +
			'that were only usable for research purpose.” And earlier: “The model weights are not covered ' +
			'by the MIT license, and are provided only for scientific purposes.”',
		homepage: 'https://github.com/adefossez/demucs',
		// 16-bit weights, 32-bit arithmetic: runs on every GPU
		file: {
			...UNBLEND,
			path: 'htdemucs_fp16.onnx',
			size: 85034606,
			sha256: '742a4f8594a48d6306da303b8b2dd8be2b54389b88557db034408b436effd775'
		},
		fileF32: null,
		net: {
			order: ['drums', 'bass', 'other', 'vocals'],
			segment: 343980,
			// 1536 samples are mirrored at both ends and two frames dropped there, which leaves the
			// first frame around sample 512; the top bin is dropped too
			stft: {
				nfft: 4096,
				hop: 1024,
				bins: 2048,
				frames: 336,
				first: 512,
				scale: 1 / 64,
				silentFrames: 2
			},
			waveform: true
		}
	},
	'bs-roformer-sw': {
		id: 'bs-roformer-sw',
		label: 'BS-RoFormer SW',
		stems: ['vocals', 'drums', 'bass', 'guitar', 'piano', 'other'],
		bytes: 351215164,
		license: 'none stated',
		homepage: 'https://huggingface.co/enerjazzer/BS-ROFO-SW-Fixed',
		// computes in 16 bits too
		file: {
			...UNBLEND,
			path: 'bs_roformer_sw_fp16.onnx',
			size: 351215164,
			sha256: '560ef7646b40c0ed4ae958caacba4fcdc17f08649f8fd56034e5895a7e26ecae'
		},
		fileF32: {
			...UNBLEND,
			path: 'bs_roformer_sw_fp32.onnx',
			size: 700419210,
			sha256: '09585bc2a70dec895ff8a2dd316314850cce4e620304eb46d6926a4e62d12461'
		},
		net: {
			order: ['bass', 'drums', 'other', 'vocals', 'guitar', 'piano'],
			segment: 588800,
			stft: {
				nfft: 2048,
				hop: 512,
				bins: 1025,
				frames: 1151,
				first: 0,
				scale: 1,
				silentFrames: 0
			},
			waveform: false
		}
	}
};

/** The file a GPU gets: `halfFloats` is whether it computes in 16 bits (WebGPU's shader-f16). */
export function splitterFile(m: SplitterModel, halfFloats: boolean): SplitterFile {
	return halfFloats ? m.file : (m.fileF32 ?? m.file);
}
