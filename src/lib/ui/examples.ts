// Word lists for the compose form: the style words shown before the training vocabulary loads, and
// the section tags. Whole songs to start from are in inspiration.ts.

/** Clickable style words, grouped as the vocabulary orders them. */
export const STYLE_WORDS: { group: string; words: string[] }[] = [
	{
		group: 'Language',
		words: [
			'English',
			'Russian',
			'Ukrainian',
			'Chinese',
			'Japanese',
			'French',
			'Italian',
			'Greek',
			'Portuguese',
			'Spanish',
			'German',
			'Instrumental'
		]
	},
	{
		group: 'Genre',
		words: [
			'pop',
			'rock',
			'folk',
			'indie folk',
			'synth-pop',
			'electronic',
			'house',
			'drum and bass',
			'hip hop',
			'jazz',
			'blues',
			'soul',
			'gospel',
			'metal',
			'ballad',
			'bossa nova',
			'chanson',
			'ambient',
			'cinematic',
			'lo-fi'
		]
	},
	{
		group: 'Voice',
		words: [
			'male vocal',
			'female vocal',
			'warm male vocal',
			'soft female vocal',
			'low male voice',
			'choir',
			'duet'
		]
	},
	{
		group: 'Instruments',
		words: [
			'acoustic guitar',
			'electric guitar',
			'piano',
			'synthesizer',
			'strings',
			'cello',
			'violin',
			'bass',
			'drums',
			'drum machine',
			'accordion',
			'saxophone',
			'trumpet',
			'harmonica',
			'organ'
		]
	},
	{
		group: 'Mood',
		words: [
			'uplifting',
			'melancholic',
			'tender',
			'energetic',
			'dark',
			'dreamy',
			'nostalgic',
			'romantic',
			'epic',
			'calm',
			'happy',
			'sad'
		]
	},
	{
		group: 'Key',
		words: ['C major', 'G major', 'D major', 'A minor', 'E minor', 'D minor', 'F major', 'B minor']
	},
	{
		group: 'Tempo',
		words: ['70 BPM', '84 BPM', '100 BPM', '120 BPM', '128 BPM', '150 BPM', '174 BPM']
	}
];

export const SECTION_TAGS = [
	'[Intro]',
	'[Verse]',
	'[Pre-Chorus]',
	'[Chorus]',
	'[Bridge]',
	'[Outro]',
	'[Instrumental]'
];
