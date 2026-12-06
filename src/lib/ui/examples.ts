// Starting points for the compose form. Style lines follow the order the models were trained on:
// language (or Instrumental) → genre → instruments and voice → mood → key → tempo.

export interface Example {
	id: string;
	label: string;
	style: string;
	lyrics: string;
	duration: number;
}

export const EXAMPLES: Example[] = [
	{
		id: 'folk',
		label: 'Indie folk · English',
		style: 'English, indie folk, warm male vocal, acoustic guitar, cello, soft frame drum, 84 BPM',
		lyrics: `[Verse]
I left the lamp burning by the open door
The wind came in and read the letters on the floor
Every name I wrote you, every word I meant
Folded in the morning where the river went

[Chorus]
Breathe on me, breathe on me
Like the morning on the sea
Carry what I couldn't say
Over the water, far away
`,
		duration: 75
	},
	{
		id: 'synthpop',
		label: 'Synth-pop · English',
		style:
			'English, synth-pop, female vocal, analog synthesizer, drum machine, bass synth, bright, nostalgic, A minor, 118 BPM',
		lyrics: `[Verse]
Neon on the windshield, city in the rain
Every traffic signal spelling out your name
We were young and reckless, running every light
Chasing down the summer on a Friday night

[Chorus]
Turn it up, turn it up
Let the radio decide
We were never giving up
Only learning how to fly
`,
		duration: 90
	},
	{
		id: 'blues',
		label: 'Chicago blues · English',
		style:
			'English, Chicago blues, gritty male vocal, electric guitar, harmonica, upright bass, shuffle drums, E major, 92 BPM',
		lyrics: `[Verse]
Woke up this morning, coffee cold as stone
Woke up this morning, coffee cold as stone
The rent man's knocking and my baby's gone

[Chorus]
I got the Monday, Monday, Monday blues
Walking these streets in a borrowed pair of shoes
`,
		duration: 75
	},
	{
		id: 'chanson',
		label: 'Chanson, a waltz · French',
		style:
			'French, chanson, waltz, accordion, nylon guitar, double bass, female vocal, tender, 3/4, 150 BPM',
		lyrics: `[Verse]
Sur le pont des Arts, le soir est tombé
Les pas des amants se sont envolés
Je garde ta main au creux de ma voix
Et Paris s'endort encore une fois

[Chorus]
Tourne, tourne, la valse du temps
Tourne, tourne, comme au printemps
`,
		duration: 70
	},
	{
		id: 'jpop',
		label: 'J-pop · Japanese',
		style:
			'Japanese, J-pop, anime opening, energetic female vocal, electric guitar, piano, drums, uplifting, 170 BPM',
		lyrics: `[Verse]
朝の光が窓をたたく
まだ見ぬ空へ走り出そう

[Chorus]
この手を伸ばして 未来をつかめ
夢はまだ終わらない
`,
		duration: 60
	},
	{
		id: 'instrumental',
		label: 'Instrumental · lo-fi',
		style:
			'Instrumental, lo-fi hip hop, mellow piano, vinyl crackle, soft drums, warm bass, relaxed, F major, 78 BPM',
		lyrics: '',
		duration: 60
	}
];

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
