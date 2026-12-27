// English: the source of every key and of each message's {placeholders}. Plural messages have one
// form per plural category of the language; rich messages use the markup described in messages.ts.
// Names stay as they are in every language: YuE2, WebGPU, GGUF, ONNX, Q6_K, yue2.cpp, Ruach
// Studio, m-a-p, Hugging Face. So do style tags and section tags, which the model reads.

export const en = {
	// <head>
	// the editor at '/', then Quick song at '/quick'
	'meta.title': 'YuE2 Studio · a free Suno alternative that runs on your own computer',
	'meta.description':
		'A free music editor in your browser. Write chords and lyrics, have the model play and sing them, work on every stem, record your own and mix it all. No account and nothing uploaded.',
	'meta.quickTitle': 'Quick song · YuE2: a whole song from your lyrics and a style',
	'meta.quickDescription':
		'Make full songs with vocals from your lyrics and a style, for free, on your own computer. No account and nothing uploaded: the YuE2 model runs right in your browser.',

	// top bar
	'top.studio': 'The studio',
	'top.mode': 'Mode',
	'top.simple': 'Simple',
	'top.pro': 'Pro',
	'top.language': 'Language',
	'top.languageAuto': 'Automatic ({language})',

	// the page about the studio: what '/' shows without JavaScript, or if the studio can't be loaded
	'about.quick': 'Quick song',
	'about.line1': 'From chords and lyrics',
	'about.line2': 'to a finished mix.',
	'about.lede':
		'YuE2 Studio is a free music editor that runs on your own computer. Write the song, let the model play and sing it, then work on every stem until it is yours. The model downloads once; nothing you write leaves your computer.',
	'about.tabs': 'Five tabs, in the order a song is made',
	'about.tabSong': 'Song',
	'about.tabSongText':
		'Sections, chords, lyrics and style. Hear the chords as you pick them, and see which lines are too long to sing.',
	'about.tabStems': 'Stems',
	'about.tabStemsText':
		'The model plays the whole band, and you get it as separate stems. Make one again, or a single section of it, and choose between the takes.',
	'about.tabRecord': 'Record',
	'about.tabRecordText':
		'Sing or play along with the song, or bring in a sound file or MIDI. Your recording becomes a stem like the others.',
	'about.tabLevels': 'Levels',
	'about.tabLevelsText': 'A fader for every stem: how loud, how far left or right, muted or alone.',
	'about.tabExport': 'Export',
	'about.tabExportText':
		'The finished mix as WAV or MP3, the stems one by one, the chords as MIDI.',
	'about.quickTitle': 'Only want a song?',
	'about.quickText':
		'Quick song takes your lyrics and a style and makes a whole song. There is nothing to edit.',
	'about.quickLink': 'Open Quick song',
	'about.needsTitle': 'What it needs',
	'about.needs':
		'A computer and a browser with WebGPU: a recent Chrome, Edge or Safari. A GPU with 8 GB or more works best. The model is a download of 3 to 5 GB, the first time only.',
	'about.noScript': 'The studio needs JavaScript. Turn it on for this page and load it again.',
	'about.failed': 'The studio couldn’t be loaded. Check your connection and try again.',
	'about.tryAgain': 'Try again',

	// hero
	'hero.line1': 'Music generation with vocals,',
	'hero.line2': 'free and local.',
	'hero.lede':
		'A free alternative to Suno that runs on your own computer. Write lyrics and a style, and get a full song with vocals. The model downloads once; nothing you write leaves your computer.',

	// notices
	'notice.noGpu': 'This browser can’t run the model.',
	'notice.mirror': '<b>Model files come from a mirror:</b> <url/>, not Hugging Face.',
	'notice.useHf': 'Use Hugging Face',
	'notice.noGpuRemote': 'You can still make songs on the remote server: choose it under Model.',
	'notice.shared':
		'<b>A shared song is in the form,</b> with its seeds and settings. Make the song to hear it.',
	'notice.sharedFastOn': 'Fast mode is on, as it was when the song was made.',
	'notice.sharedFastOff': 'Fast mode is off, as it was when the song was made.',
	'notice.sharedOther':
		'It was made with {made}, which this page can’t run, so the song will come out different.',
	'notice.sharedRemote':
		'It was made on the remote server: choose it under Model to make it there again.',
	'notice.sharedSimple':
		'<b>A shared song is in the form.</b> Simple mode makes new takes: switch to Pro to make this one again.',
	'notice.sharedMusic': 'Its music comes with the link: change the form and new music is written.',
	'notice.sharedServer':
		'The remote server would make it with {made}, so the song will come out different: choose This device under Model to make it as it was.',
	'notice.sharedUndo': 'Undo',
	'notice.sharedBroken':
		'This share link can’t be read. It may be cut short, or come from a newer version of this page.',
	'notice.dismiss': 'Dismiss',

	// the go dock
	'dock.working': 'Working…',
	'dock.makeFromScore': 'Make the song from this score',
	'dock.make': 'Make the song',
	'dock.newTakes': 'No two takes alike.',
	'dock.seedsKept': 'Seeds kept from the form.',
	'dock.seedsNew': 'New seeds every run.',
	'dock.time': 'A minute of music takes several minutes on a laptop GPU.',
	'dock.firstRun': 'The first song takes a while: the model downloads first, just once.',

	// takes and the empty state
	'takes.title': 'Your takes',
	'how.title': 'How it works',
	'how.scoreTitle': 'The score.',
	'how.score':
		'The music tower writes an ABC score of your song: key, meter, tempo, sections, melody and chords.',
	'how.tokensTitle': 'The music tokens.',
	'how.tokens':
		'Guided by the style, lyrics and its own score, it writes {rate} tokens per second of music.',
	'how.soundTitle': 'The sound.',
	'how.sound':
		'The sound tower paints the sound from them, and the decoder renders it as 48 kHz stereo.',
	// the same three steps in simple mode, without the machinery
	'how.scoreSimple':
		'First the model composes a score for your song: key, tempo, sections, melody and chords.',
	'how.musicTitle': 'The music.',
	'how.musicSimple':
		'Then it writes the music itself, following your style, your lyrics and the score.',
	'how.soundSimple':
		'Last, it turns the music into sound: your finished song, ready to play and download.',
	'how.note':
		'Everything runs on your computer, and nothing is uploaded. The model (3–5 GB) downloads the first time and stays saved. A GPU with 8 GB or more and a recent Chrome, Edge or Safari work best.',
	footer:
		'Models: <ftw/> by Ruach Studio (CC BY-NC-SA 4.0) and <map/> by m-a-p (CC BY-NC 4.0); decoders by m-a-p and Ruach Studio (CC BY-NC 4.0). Non-commercial use only. Pipeline ported from <cpp/> (MIT). The models download from Hugging Face.',
	// beside the attribution its licence has, which stays as it is; <source> links the engine's code
	'footer.blood':
		'The Blood engine on this server is a modified version, made for this project. Ruach Studio’s author has not made or endorsed it. <source>Its source code</source>.',
	// the MP3 export's encoder: <lame>, <lgpl> and <source> link its notice, license and source
	'footer.mp3': 'MP3 export uses <lame>LAME</lame> (<lgpl>LGPL</lgpl>, <source>source</source>).',
	// only where the songs are made on this computer
	'footer.private': 'Nothing you write is sent anywhere.',
	// <commit/>: the short hash of the commit the site was built from, linked to it on GitHub
	'footer.version': 'Version <commit/>.',

	// 01 Your song
	'compose.region': 'Song',
	'compose.title': 'Your song',
	'compose.inspiration': 'Search for inspiration',
	'compose.inspirationPlaceholder': 'Search for inspiration…',
	// the language filter beside the search: the songs' language, not the UI's
	'compose.inspirationLanguage': 'Sung in',
	'compose.inspirationAllLanguages': 'All languages',
	'compose.inspirationResults': 'Songs',
	'compose.inspirationBrowse': {
		one: '{count} song to start from. Search by genre, mood or a word from the lyrics.',
		other: '{count} songs to start from. Search by genre, mood or a word from the lyrics.'
	},
	'compose.inspirationMatches': { one: '{count} song', other: '{count} songs' },
	'compose.inspirationMore': {
		one: '{count} more: add a word to narrow the search',
		other: '{count} more: add a word to narrow the search'
	},
	'compose.inspirationNone': 'No song matches. Try a genre, a mood or a word from the lyrics.',
	'compose.inspirationAi': 'All of these songs were written by AI, for this app.',
	'compose.inspirationLoading': 'Loading songs…',
	'compose.inspirationFailed':
		'The songs could not be loaded. Check your connection and try again.',
	'compose.style': 'Style',
	'compose.browseTags': 'Browse tags',
	'compose.hideTags': 'Hide tags',
	'compose.styleHint':
		'Start with the language (or <em>Instrumental</em>), then genre, voice, instruments, mood, key and BPM. Any words work; separate tags with commas.',
	'compose.vocabHint': {
		one: 'Suggestions and counts come from the <link>{count} training track</link> of YuE2-RS-FTW-4.6B: a word the model met often is a word it understands.',
		other:
			'Suggestions and counts come from the <link>{count} training tracks</link> of YuE2-RS-FTW-4.6B: a word the model met often is a word it understands.'
	},
	'compose.vocabHintSimple': {
		one: 'Suggestions and counts come from the <link>{count} track</link> the model learned from: a word it heard often is a word it understands.',
		other:
			'Suggestions and counts come from the <link>{count} tracks</link> the model learned from: a word it heard often is a word it understands.'
	},
	'compose.wordGroups': 'Style word groups',
	'compose.trainingTracks': { one: '{count} training track', other: '{count} training tracks' },
	'compose.lyrics': 'Lyrics',
	'compose.sections': { one: '{count} section', other: '{count} sections' },
	'compose.sungLines': { one: '{count} sung line', other: '{count} sung lines' },
	'compose.insertTag': 'Insert a section tag',
	'compose.lyricsPlaceholder':
		'[Verse]\nOne sung phrase per line\n\n[Chorus]\n…\n\nLeave empty for an instrumental.',
	'compose.lyricsHint':
		'Section tags stay in English in every language. One line is one sung phrase; a stress mark helps a word that is often misread.',
	'compose.length': 'Length, at most',
	'compose.lengthHint':
		'The model ends the song where the song ends; this only caps it. Every extra second costs generation time.',

	// the style box
	'style.placeholder': 'Language, genre, voice, instruments, mood, key, tempo',
	'style.together': 'Often together with your tags',
	'style.startWithLanguage': 'Start the style with the language',
	'style.suggestions': 'Tags from the training data',
	'style.sung': '{count} of them with sung lyrics',
	'style.yourTags': 'Your tags in the training data',
	'style.known': {
		one: '{category} · {count} training track, {sung} with lyrics',
		other: '{category} · {count} training tracks, {sung} with lyrics'
	},
	'style.unknown':
		'Your own tag: not in the training data, so the model has to guess what it means',

	// tag categories of the training vocabulary
	'category.language': 'Language',
	'category.instrumental': 'Instrumental',
	'category.genre': 'Genre',
	'category.voice': 'Voice',
	'category.instrument': 'Instruments',
	'category.mood': 'Mood',
	'category.emotion': 'Emotion',
	'category.key': 'Key',
	'category.tempo': 'Tempo',
	'category.sound': 'Sound',
	'category.theme': 'Theme',
	'category.form': 'Form',
	'category.trigger': 'Trigger',
	'category.other': 'Other',

	// 02 Score & chords
	'score.region': 'Score',
	'score.title': 'Score & chords',
	'score.mode': 'Score mode',
	'score.full': 'Full score',
	'score.fullNote': 'melody and chords',
	'score.melody': 'Melody',
	'score.melodyNote': 'free accompaniment',
	'score.off': 'Off',
	'score.offNote': 'no score',
	'score.introOff':
		'No score: the music tokens follow the style and the lyrics directly. Switch to <em>Full score</em> to plan melody and chords first.',
	'score.introFull':
		'The model first writes an ABC score of the song: key, meter, tempo, sections, a vocal line and chords; the music then follows it. Write it now to edit chords and notes before the song is made, paste your own, or leave it empty and the model writes it during generation.',
	'score.introMelody':
		'The model first writes an ABC score of the song: key, meter, tempo, sections, a vocal line; the music then follows it. Write it now to edit chords and notes before the song is made, paste your own, or leave it empty and the model writes it during generation.',
	'score.write': 'Write the score',
	'score.writeNew': 'Write a new score',
	'score.stop': 'Stop',
	'score.transpose': 'Transpose',
	'score.down': 'Transpose down a semitone',
	'score.up': 'Transpose up a semitone',
	'score.undo': 'Undo edits',
	'score.clear': 'Clear',
	'score.key': 'Key',
	'score.meter': 'Meter',
	'score.tempo': 'Tempo',
	'score.edited': 'edited',
	'score.chords': 'Chords',
	'score.chordsHint': '· click to change all uses',
	'score.replaceChord': 'Replace chord {chord}',
	'score.uses': { one: '{count} use', other: '{count} uses' },
	'score.sheet': 'Sheet',
	'score.abcText': 'ABC text',
	'score.writing': 'writing…',
	'score.none': 'No score yet.',
	'score.renderFailed': 'Notation preview failed: {error}',

	// 03 Generation
	'pro.region': 'Advanced settings',
	'pro.title': 'Generation',
	'pro.applyPreset': 'Apply a preset',
	'pro.presetPlaceholder': 'Apply preset…',
	'pro.guidance': 'Guidance',
	'pro.cfgMusic': 'Music (style)',
	'pro.cfgMusicNote': '· 1 = off · −1 = protocol default',
	'pro.cfgLyrics': 'Lyrics',
	'pro.same': 'same',
	'pro.streams': {
		one: '{count} stream per music token.',
		other: '{count} streams per music token.'
	},
	'pro.guidanceHint':
		'Dual guidance pulls toward the style and the words at separate strengths: <code>{formula}</code>. Higher lyrics guidance gives steadier pronunciation.',
	'pro.sampling': 'Sampling',
	'pro.samplingScore': 'Score',
	'pro.samplingMusic': 'Music tokens',
	'pro.samplingCell': '{stage} {field}',
	'pro.temperature': 'Temperature',
	'pro.topP': 'Top-p',
	'pro.topK': 'Top-k',
	'pro.repetition': 'Repetition',
	'pro.window': 'Window',
	'pro.minTokens': 'Min tokens',
	'pro.maxTokens': 'Max tokens',
	'pro.samplingHint':
		'The repetition penalty divides a logit by penalty<sup>count</sup> for every time its id appears in the window. Music tokens run at 25 per second; the length slider caps them too.',
	'pro.sound': 'Sound',
	'pro.steps': 'Denoising steps',
	'pro.solver': 'Solver',
	'pro.evalsHint': {
		one: '{count} pass through the sound model · {note}.',
		other: '{count} passes through the sound model · {note}.'
	},
	'pro.seeds': 'Seeds',
	'pro.keepSeeds': 'Keep these seeds (otherwise each run draws new ones)',
	'pro.musicSeed': 'Music seed',
	'pro.musicSeedNote': '· score and tokens',
	'pro.soundSeed': 'Sound seed',
	'pro.soundSeedNote': '· the take',
	'pro.newSeed': 'New seed',
	'pro.newMusicSeed': 'New music seed',
	'pro.newSoundSeed': 'New sound seed',
	'pro.seedsHint':
		'−1 means pick a new random seed. If you like a take, keep its music seed and vary only the sound seed to get more versions of it.',
	'pro.scoreGuard': 'Score guard',
	'pro.replan': 'Re-plan a broken score (no key or meter) before any music is made',
	'pro.retries': 'retries',
	'pro.fastMode': 'Fast mode',
	'pro.fastKernels': 'Faster GPU kernels (WebGPU · GGUF engine)',
	'pro.fastHint':
		'Fast mode rounds some float math differently, within yue2.cpp’s own test tolerances. The same seeds then make a different take than yue2.cpp or Ruach Studio would. Turn it off for an exact match.',
	'pro.reset': 'Reset',
	'pro.resetButton': 'Reset all settings',
	'pro.resetHint':
		'Puts every setting back to its default, the language and the model choice included. Your takes and downloaded models stay.',
	'pro.resetConfirm':
		'Reset all settings to their defaults? Your takes and downloaded models stay.',

	// Rig. Simple mode names the models by what the choice means and says what their licences
	// mean; Pro mode shows their names, sizes, layers and licences, the engine and the files.
	'rig.region': 'Model',
	'rig.storage': 'Storage…',
	'rig.model': 'Model',
	'rig.better': 'Better',
	'rig.betterNote': 'Higher quality, takes longer',
	'rig.faster': 'Faster',
	'rig.fasterNote': 'Quicker drafts, smaller download',
	'rig.fasterNoteRemote': 'Quicker drafts',
	'rig.nonCommercial': 'Non-commercial use only',
	'rig.layers': { one: '{count} layer', other: '{count} layers' },
	'rig.engine': 'Engine',
	'rig.gpu': 'GPU: {adapter}',
	'rig.notYet': '{description} (not available yet)',
	'rig.soon': 'soon',
	'rig.weights': 'Weights',
	'rig.decoder': 'Decoder',
	'rig.download': 'first-run download, cached in your browser afterwards',
	'rig.downloadOnce': 'download the first time, then saved in this browser',
	'rig.runOn': 'Run on',
	'rig.thisDevice': 'This device',
	'rig.remote': 'Remote server',
	'rig.remoteNote':
		'Your song is made on a remote server, without using your own device’s resources. Offered on a best-effort basis.',
	'rig.remoteQueue': 'Remote server queue: {count} waiting',
	'rig.remoteQueueRunning': 'Remote server queue: {count} waiting, one song being made',
	'rig.remoteDown': 'Can’t reach the server right now.',
	'rig.remoteNoModel': 'The server doesn’t run this model: pick the other one.',

	// the run
	'run.region': 'Progress',
	'run.stopped': 'Stopped',
	'run.cancel': 'Cancel',
	'run.writingScore': 'Writing the score…',
	'run.makingSong': 'Making the song…',
	'run.failed': 'Something went wrong',
	'run.tryAgain': 'Try again',
	'run.done': 'Done',
	'run.scoreReady': 'The score is ready to edit.',
	'run.takeBelow': 'Your take is below.',
	'run.elapsed': 'Elapsed',
	'run.allStages': { one: '{count} stage', other: 'All {count} stages' },
	'run.scorePreview': 'The model’s score',
	'run.showLog': 'Show log ({count})',
	'run.hideLog': 'Hide log ({count})',
	'run.tokens': { one: '{count} token', other: '{count} tokens' },
	'run.musicSeconds': '{seconds} s of music',
	'run.upTo': 'up to {total}',
	'run.each': '{seconds} s each',
	'run.left': '~{time} left',
	'run.remote': 'On the remote server',
	'run.remoteConnecting': 'Connecting to the server…',
	'run.remoteAhead': { one: '{count} song ahead of yours', other: '{count} songs ahead of yours' },
	'run.remoteNext': 'Yours is next',
	'run.remoteStarting': 'Starting on the server…',
	'run.kernels': 'GPU kernels',
	'run.kernelsMusic': 'music tower',
	'run.kernelsSound': 'sound tower',
	'run.kernelsDecoder': 'decoder',
	'run.kernelFast': 'fast',
	'run.kernelExact': 'exact',
	'run.kernelsOff': 'exact: fast mode is off',
	'run.kernelsUntimed': 'exact: this kind of GPU has not been timed yet',
	'run.kernelsUnfit': 'exact: the fast ones do not run on this GPU',

	// stages of a run
	'stage.engine': 'Starting the engine',
	'stage.tokenizer': 'Loading the tokenizer',
	'stage.load-ar': 'Loading the music tower',
	'stage.score': 'Writing the score',
	'stage.music': 'Writing the musical tokens',
	'stage.load-nar': 'Loading the sound tower',
	'stage.sound': 'Painting the sound',
	'stage.load-vae': 'Loading the decoder',
	'stage.decode': 'Decoding the audio',

	// the same stages in simple mode: what happens to the song, not the parts that do it
	'simpleStage.engine': 'Getting ready',
	'simpleStage.tokenizer': 'Reading the lyrics',
	'simpleStage.load-ar': 'Loading the music model',
	'simpleStage.score': 'Writing the score',
	'simpleStage.music': 'Writing the music',
	'simpleStage.load-nar': 'Loading the sound model',
	'simpleStage.sound': 'Making the sound',
	'simpleStage.load-vae': 'Loading the audio model',
	'simpleStage.decode': 'Finishing the audio',

	// the pipeline's own stage lines that carry a number (the fixed ones are in external.ts)
	'pipeline.scoreAgain': 'Writing the score again (try {n})',
	'pipeline.downloading': 'Downloading {file}',
	'pipeline.uploadMusic': 'Uploading the music tower ({file})',
	'pipeline.uploadSound': 'Uploading the sound tower ({file})',
	'pipeline.uploadDecoder': 'Uploading the decoder ({file})',
	'pipeline.graphMusic': 'Music tower: {graph}',
	'pipeline.graphSound': 'Sound tower: {graph}',
	'pipeline.graphDecoder': 'Decoder: {graph}',
	'pipeline.graphUploadMusic': 'Music tower: uploading {graph}',
	'pipeline.graphUploadSound': 'Sound tower: uploading {graph}',
	'pipeline.graphUploadDecoder': 'Decoder: uploading {graph}',

	// errors the UI itself raises
	'error.engineGone': 'This take was made with an engine this version no longer has.',
	'error.restarted': 'The engine was restarted.',
	'error.unknown': 'Unknown error.',
	'error.unknownEngine': 'Unknown engine “{id}”.',
	'error.deviceLost': 'The GPU device was lost; the engine restarts on the next run.',
	'error.remoteUnreachable':
		'Can’t reach the remote server. Check your connection, or try again later.',
	'error.remoteBusy':
		'You already have a song on the server. It makes one at a time per visitor: wait for that one to finish.',
	'error.remoteFull': 'The server’s queue is full. Try again in a few minutes.',
	'error.remoteLost': 'The server lost this song (it may have restarted). Try again.',
	'error.remoteNoModel': 'The remote server doesn’t run this model.',

	// a take
	'take.untitled': 'Untitled',
	'take.noStyle': 'No style line',
	'take.seeds': 'Music seed · sound seed',
	'take.truncatedNote': 'A stage hit its token budget',
	'take.truncatedNoteSimple': 'The model hit a length limit before the song’s end',
	'take.truncated': 'cut at the limit',
	'take.newTakeOf': 'new take of “{title}”',
	'take.downloadWav': 'Download WAV',
	// the MP3 export, made on the click and kept for the session: {percent} comes formatted
	// (25%, 25 %); <detail/> is the encoder's own message, shown in English
	'take.downloadMp3': 'Download MP3',
	'take.saveMp3': 'Save MP3',
	'take.mp3Queued': 'MP3 queued',
	'take.mp3Encoding': 'Encoding MP3',
	'take.mp3Progress': 'Encoding MP3 {percent}',
	'take.mp3Ready': 'MP3 ready to save',
	'take.mp3Saved': 'MP3 saved',
	'take.mp3Failed': 'MP3 export failed.',
	'take.mp3FailedDetail': 'MP3 export failed: <detail/>',
	'take.share': 'Share',
	'take.shareNote': 'Copy a link with this song’s seeds and settings, to make it again',
	'take.shareNoteSimple': 'Copy a link that makes this song again',
	'take.linkCopied': 'Link copied',
	'take.shareManual': 'Copy this link to share the song:',
	'take.newTake': 'New take',
	'take.newTakeNote': 'Same music, new sound seed',
	'take.newTakeNoteSimple': 'Keeps the music and changes the sound',
	'take.waitForRun': 'The current run needs to finish first',
	'take.remote': 'Remote server',
	'take.reuse': 'Edit & reuse',
	'take.replayJson': 'Replay JSON',
	'take.delete': 'Delete',
	'take.details': 'Details',
	'take.made': 'Made',
	'take.madeIn': 'Made in',
	'take.madeInValue': '{time} ({factor}× the song’s length)',
	'take.score': 'Score',
	'take.scoreValue': {
		one: '{count} token at {rate} tok/s',
		other: '{count} tokens at {rate} tok/s'
	},
	'take.music': 'Music tokens',
	'take.musicValue': '{tokens}, {ms} ms/step over {streams}',
	'take.tokens': { one: '{count} token', other: '{count} tokens' },
	'take.streams': { one: '{count} stream', other: '{count} streams' },
	'take.prefill': 'Prefill',
	'take.rate': '{rate} tok/s',
	'take.sound': 'Sound',
	'take.soundValue': '{evaluations}, {each} each ({solver}, {steps})',
	'take.evaluations': { one: '{count} evaluation', other: '{count} evaluations' },
	'take.steps': { one: '{count} step', other: '{count} steps' },
	'take.decoder': 'Decoder',
	'take.decoderValue': '{seconds} s per minute of audio',
	'take.kernels': 'Kernels',
	'take.kernelsFast': 'fast (rounding differs from yue2.cpp)',
	'take.kernelsExact': 'exact (same as yue2.cpp for the same seeds)',
	'take.guidance': 'Guidance',
	'take.guidanceLyrics': '{cfg} / lyrics {lyrics}',

	// the player
	'player.play': 'Play “{title}”',
	'player.pause': 'Pause “{title}”',
	'player.position': 'Position in “{title}”',
	'player.time': '{time} of {total}',

	// Compare runs
	'compare.title': 'Compare runs',
	'compare.note':
		'Speed of every take on this device, so the two engines and the quantizations can be compared. Runs with the same settings compare best.',
	'compare.take': 'Take',
	'compare.engine': 'Engine',
	'compare.model': 'Model',
	'compare.length': 'Length',
	'compare.score': 'Score tok/s',
	'compare.scoreNote': 'Score tokens per second',
	'compare.music': 'Music ms/step',
	'compare.musicNote': 'Milliseconds per music-token step (all guidance streams)',
	'compare.prefill': 'Prefill tok/s',
	'compare.prefillNote': 'Prefill tokens per second',
	'compare.sound': 'Sound /eval',
	'compare.soundNote': 'Seconds per evaluation of the sound tower',
	'compare.vae': 'VAE s/min',
	'compare.vaeNote': 'Decoder seconds per minute of audio',
	'compare.total': 'Total',

	// Storage
	'storage.title': 'Storage',
	'storage.close': 'Close',
	'storage.lead':
		'Model files are downloaded once and kept in this browser’s private storage for this site.',
	'storage.usage': 'Using {usage} of {quota} available.',
	'storage.evict': 'The browser may delete them if it runs low on space.',
	'storage.old': 'old version',
	'storage.partial': 'partial',
	'storage.delete': 'Delete',
	'storage.total': { one: '<size/> in {count} file', other: '<size/> in {count} files' },
	'storage.deleteAll': 'Delete all',
	'storage.confirmDeleteAll':
		'Delete every downloaded model file? They will be downloaded again when needed.',
	'storage.empty': 'Nothing downloaded yet.',
	'storage.mirror': 'Advanced: local model mirror',
	'storage.mirrorHint':
		'Read model files from a local server laid out as <code>{layout}</code> (with CORS and Range support) instead of Hugging Face. Files read this way are not cached.',
	'storage.use': 'Use',
	'storage.reset': 'Reset',
	'storage.using': 'Using <code>{url}</code>',

	// units
	'unit.B': 'B',
	'unit.KB': 'KB',
	'unit.MB': 'MB',
	'unit.GB': 'GB',
	'unit.TB': 'TB',
	'unit.ms': '{value} ms',
	'unit.s': '{value} s',
	'unit.perSecond': '{value}/s'
} as const;
