// The Settings page (studio/ui/settings): the one place that names engines, weights, decoders and
// seeds. Words as on the old page (src/lib/i18n): sv motor, vikter, avkodare, lösare, seed;
// uk рушій, ваги, декодер, розвʼязувач, сід.

import { defineTexts } from './index';

export const settingsTexts = defineTexts({
	en: {
		title: 'Settings',
		search: 'Search settings',
		clearSearch: 'Clear the search',
		found: { one: '{count} setting found', other: '{count} settings found' },
		nothing: 'No setting is called “{query}”',
		nothingText: 'Try another word, or clear the search to see them all.',
		groups: 'Groups of settings',
		reset: 'Reset to defaults',
		resetWhat: 'Reset to defaults: {what}',
		resetAll: 'Reset all settings',
		resetAllDone: 'All settings are back to the defaults. Your songs and downloads stayed.',
		mock: 'This page was opened for trying things out (?mock): test tones stand in for the models, and nothing is downloaded.',
		busy: 'Something is being made. Wait until it is done.',

		'group.place': 'Where songs are made',
		'group.model': 'Song model',
		'group.stems': 'Stems and notes',
		'group.making': 'Making',
		'group.fine': 'Fine tuning',
		'group.playing': 'Playing and recording',
		'group.storage': 'Storage',
		'group.language': 'Language',
		'group.about': 'About',

		// where songs are made
		'place.browser': 'This browser',
		'place.browserText': 'Uses this computer’s graphics card. Nothing you write leaves it.',
		'place.own': 'The server on this computer',
		'place.ownText':
			'A program beside the browser does the work. Nothing you write leaves this computer.',
		'place.remote': 'Remote server',
		'place.server': 'Server',
		'place.server-old': 'It is too old for the studio. Choose this browser instead.',
		'place.server-no-model': 'It doesn’t have the model you chose. Take another one below.',
		'place.remoteText':
			'Your chords, lyrics and style are sent to it, and the music it has made for you. Recordings stay here.',
		'place.card': 'Graphics card',
		'place.cardUnnamed': 'found, the browser doesn’t name it',
		'place.cardLooking': 'looking…',
		'place.cardNone': 'none this browser can use',
		'place.engine': 'Engine',
		'place.models': 'Models',
		'place.queue': 'Queue',
		'place.queueFree': 'free now',
		'place.queueRunning': 'one song being made, nobody waiting',
		'place.queueWaiting': { one: '{count} song waiting', other: '{count} songs waiting' },
		'place.longest': 'Longest song',
		'place.asking': 'Asking the server…',
		'place.splitHere':
			'Splitting into stems and finding notes happen in this browser, wherever the songs are made.',
		'place.splitThere':
			'The server also splits songs into stems and finds the notes of recordings.',
		'place.noSplit':
			'This browser can’t split songs into stems: a song from the server arrives as one stem. A current Chrome, Edge or Safari can.',
		'place.memory': 'Graphics memory',
		'place.memoryText':
			'The models stay loaded after a song, so that the next one starts sooner. Other programs may need the room.',
		'place.free': 'Free it now',
		'place.fallback':
			'Its own engine doesn’t suit its graphics card: the C++ engine makes the songs, and takes longer.',
		'place.fallbackMissing':
			'Its engine doesn’t quite suit its graphics card, and the C++ engine that should take over isn’t available: songs may take longer, and differ a little.',
		'place.freed': 'The graphics memory is free. The next song loads the models again.',

		'blood.title': 'Use your computer’s own engine: Blood',
		'blood.text':
			'Blood makes the same songs with the same models outside the browser: with Metal on a Mac, with Vulkan on Linux and Windows. In a copy of the <source>source code</source>, run these two lines:',
		'blood.system': 'The computer it runs on',
		'blood.line': 'Line {n}',
		'blood.copy': 'Copy',
		'blood.copied': 'Copied',
		'blood.then':
			'Then open <address>the studio it serves</address>, which finds the engine by itself. It keeps its own songs and models, so the models are downloaded once more.',
		'blood.needs.mac':
			'Needs a Mac with Apple silicon, macOS 15 or later, <code>Bun</code>, <code>Blood 0.0.23</code>, <code>CMake</code> and Xcode’s command line tools. <help>More in the instructions</help>.',
		'blood.needs.linux':
			'Needs a graphics card like AMD’s RDNA 3 with Mesa’s driver, <code>Bun</code>, <code>Blood 0.0.23</code>, <code>Clang</code>, <code>CMake</code>, a C++ compiler, Vulkan’s headers and loader, and <code>glslc</code>. <help>More in the instructions</help>.',
		'blood.needs.windows':
			'The lines are for PowerShell. Needs 64-bit Windows 10 or 11, a graphics card like AMD’s RDNA 3, <code>Bun</code>, <code>Blood 0.0.23</code>, <code>LLVM</code>, Visual Studio’s Build Tools for C++ and the Vulkan SDK. <help>More in the instructions</help>.',
		'blood.modified':
			'The Blood engine is a modified version, made for this project. Ruach Studio’s author has not made or endorsed it. <source>Its source code</source>.',

		// the song model
		'model.song': 'Model',
		'model.better': 'Better',
		'model.betterText': 'Higher quality, takes longer.',
		'model.faster': 'Faster',
		'model.fasterText': 'About a quarter less work for every song, and a smaller download.',
		'model.weights': 'Weights',
		'model.weightsText':
			'The same model, stored more or less exactly. More exact files are larger and need more graphics memory.',
		'model.Q6_K': 'Smaller. Checked against the original program.',
		'model.Q8_0': 'Closer to the original, and larger. Less tested here.',
		'model.Q8_0.authors':
			'Closer to the original, and larger. Its authors recommend it; here it is less tested.',
		'model.q8': '8 bits: closer to the original.',
		'model.q4': '4 bits: smaller, and it sounds worse.',
		'model.memory': 'About {size} of graphics memory for a song of three minutes',
		'model.usual': 'Default',
		'model.fits': 'Suits this computer',
		'model.tight': 'May be too large for this computer',
		'model.machine': 'This browser says the computer has {gigabytes} GB of memory.',
		'model.machineMore': 'This browser says the computer has {gigabytes} GB of memory or more.',
		'model.machineUnknown':
			'This browser doesn’t say how much memory the computer has. If songs stop with a message about memory, take the smaller file.',
		'model.decoder': 'Decoder',
		'model.decoderText': 'The last step: turns what the model has painted into sound you can hear.',
		'model.map-vae': 'From the makers of YuE2. The smallest.',
		'model.rs-x3-v1': 'Ruach Studio’s first.',
		'model.rs-x3-v2': 'Ruach Studio’s own choice of the three.',
		'model.engine': 'Engine',
		'model.engineText':
			'The program that runs the model in this browser. Each has files of its own.',
		'model.serverRuns': 'On the server: {weights}, {decoder}. Nothing is downloaded here.',
		'model.serverLacks': 'The server doesn’t have this one.',

		// what is on this computer
		'files.there': 'Downloaded',
		'files.partly': '{have} of {size} downloaded',
		'files.none': 'Not downloaded yet',
		'files.size': 'Size',
		'files.delete': 'Delete {name} from this computer',
		'files.deleteTitle': 'Delete the file?',
		'files.deleteFailed': 'It couldn’t be deleted. Another tab may be using it.',
		'files.deleteText': '{name} takes {size}. It is downloaded again when a song needs it.',

		'licence.label': 'Licence: {name}',
		'licence.nonCommercial': 'Non-commercial use only',
		'licence.unclear': 'Licence: not clear. Its author’s own words:',
		'licence.none': 'Licence: its authors state none, so ask them before you publish or sell.',
		'licence.page': 'Its page',

		// stems and notes
		'stems.splitter': 'Splitter',
		'stems.splitterText':
			'Takes a finished song apart into its instruments. Songs that are split already stay as they are.',
		'stems.splitterThere':
			'Takes a finished song apart into its instruments, on the server. Songs that are split already stay as they are.',
		'stems.htdemucs': '4 stems, quick',
		'stems.htdemucsText': 'Guitar, piano and all the rest stay together in Other.',
		'stems.bs-roformer-sw': '6 stems, better',
		'stems.bs-roformer-swText':
			'Guitar and piano come by themselves. Slower, and four times the download.',
		'stems.bs-roformer-swThere': 'Guitar and piano come by themselves.',
		'stems.finder': 'Note finder',
		'stems.finderText':
			'Writes down the notes of a recording or a stem, one voice or instrument at a time.',
		'stems.finderAway':
			'Writes down the notes of a recording or a stem, one voice or instrument at a time, on the server.',
		'stems.finderThere': 'Comes with the studio',
		'stems.finderLicence':
			'Its author adds that part of what it learned from does not allow commercial use, and that it is not settled whether that binds the model.',

		// making
		'making.takes': 'Takes from one press',
		'making.takesText': 'Each take needs as long as the first.',
		'making.song': 'The whole song',
		'making.sections': 'A section again',
		'making.stem': 'A stem alone',
		'making.stemText': 'A stem made alone often holds other sounds as well, so several tries help.',
		'making.clean': 'Clean up a stem made alone',
		'making.cleanText':
			'Puts it through the splitter and keeps only what sounds like its own instrument.',
		'making.strength': 'Strength in new songs',
		'making.strengthText': 'Songs you have keep their own, on the Song tab.',
		'making.style': 'Style',
		'making.styleText': 'How closely the music follows the style line.',
		'making.lyrics': 'Lyrics',
		'making.lyricsText':
			'Higher: more of the words can be understood. Too high, and the band fades.',

		// fine tuning
		'fine.steps': 'Steps',
		'fine.stepsText':
			'Passes over the sound. Half as many take half the time for this part, and sound rougher.',
		'fine.stepsServer': 'The server takes {count} at the most.',
		'fine.fast': 'Fast mode',
		'fine.fastText':
			'Rounds numbers differently to save time. Turned off, the sums are those of the original program, and so are the takes for the same seed.',
		'fine.solver': 'Solver',
		'fine.solverText': 'How each step is worked out.',
		'fine.twice': 'Twice the work at every step.',
		'fine.sampling': 'Sampling',
		'fine.samplingText':
			'How freely the music is drawn, 25 times a second. The defaults come from the model’s authors.',
		'fine.temperature': 'Temperature',
		'fine.temperatureText': 'Higher: more surprises, and more mistakes.',
		'fine.topP': 'Top-p',
		'fine.topPText': 'Draws only from the likeliest choices that together make up this share.',
		'fine.topK': 'Top-k',
		'fine.topKText': 'And from no more choices than this.',
		'fine.repetition': 'Repetition penalty',
		'fine.repetitionText': 'Above 1, what was just played is less likely to come again.',
		'fine.window': 'Penalty window',
		'fine.windowText': 'How far back it looks.',
		'fine.seconds': '{value} s',
		'fine.seed': 'Seed',
		'fine.seedText':
			'The number a take is drawn from. Keep one, and the same press on the same song gives the same takes again.',
		'fine.seedNew': 'New for every take',
		'fine.seedKept': 'Keep one',
		'fine.seedDraw': 'Draw another',

		// playing and recording
		'playing.input': 'Microphone',
		'playing.inputText': 'Used on the Record tab, without the filters meant for calls.',
		'playing.inputAsk': 'Its name shows once you have allowed the microphone.',
		'playing.inputUsual': 'The system’s choice',
		'playing.inputNamed': 'Microphone {n}',
		'playing.inputGone': 'The one used last (not plugged in)',
		'playing.turnOn': 'Turn on',
		'playing.turnOff': 'Turn off',
		'playing.level': 'What comes in',
		'playing.delay': 'Delay',
		'playing.delayText':
			'The way from the speakers to the microphone and back. It is taken out of every recording, so that it lands on the beat.',
		'playing.delayMeasured': 'measured for this microphone',
		'playing.delayGuess': 'the browser’s guess, often 10 to 30 ms off',
		'playing.delayClosed': 'Turn the microphone on to measure it.',
		'playing.measure': 'Measure',
		'playing.measuring': 'Listening…',
		'playing.measureText':
			'Measuring plays six short sounds: turn the speakers up, or hold a headphone to the microphone.',
		'playing.measured': 'Measured: {ms} ms.',
		'playing.notHeard':
			'The sounds weren’t heard. Turn the speakers up, or hold a headphone to the microphone.',
		'playing.forget': 'Forget it',
		'playing.monitor': 'Hear yourself',
		'playing.monitorText': 'Through the studio, a little late. Only with headphones, or it howls.',
		'playing.countIn': 'Count-in',
		'playing.countInText': 'Bars clicked before a recording begins.',
		'playing.preRoll': 'Run-up',
		'playing.preRollText': 'Bars of the song you hear before a recording begins.',
		'playing.none': 'None',
		'playing.click': 'Metronome',
		'playing.clickText': 'Clicks along while the song plays. Never in what you export.',
		'playing.clickLevel': 'Loudness',
		'playing.guide': 'Chord guide',
		'playing.guideText': 'Simple instruments play your chords. Never in what you export.',
		'playing.guideAuto': 'Until there is music',
		'playing.guideOn': 'Always',
		'playing.guideOff': 'Never',

		// storage
		'storage.used': 'In use',
		'storage.room': 'The browser allows this site about {quota}.',
		'storage.sounds': 'Songs',
		'storage.models': 'Models',
		'storage.stretched': 'Stretched copies',
		'storage.quick': 'Quick song',
		'storage.reading': 'Counting…',
		'storage.kept': 'Kept until you delete it',
		'storage.keptText': 'The browser has promised not to clear this site by itself.',
		'storage.notKept': 'The browser may clear it',
		'storage.notKeptText':
			'When the disk runs full, or after weeks without a visit. Ask it to keep your songs, and save files of those that matter.',
		'storage.unknown':
			'This browser doesn’t say whether it keeps your songs. Save files of those that matter.',
		'storage.ask': 'Ask it to keep them',
		'storage.askNo':
			'The browser said no. It often agrees once you have used the page more. Until then, save your songs as files.',
		'storage.songs': 'Your songs',
		'storage.songCount': { one: '{count} song', other: '{count} songs' },
		'storage.songsText': 'Sizes are of their sounds; copies of a song share them.',
		'storage.saveAll': 'Save all as files',
		'storage.saveAllText':
			'One ZIP with a file for each song. Unpack it, and any studio opens them.',
		'storage.saving': 'Packing: {done} of {count}',
		'storage.saved': { one: '{count} song saved.', other: '{count} songs saved.' },
		'storage.savedDamaged': {
			one: '{count} song saved. Some sounds are missing: {names}.',
			other: '{count} songs saved. Some sounds are missing: {names}.'
		},
		'storage.saveFailed': 'The songs couldn’t be packed.',
		'storage.open': 'open now',
		'storage.deleteSong': 'Delete {name}',
		'storage.showSongs': 'Show the songs',
		'storage.loose': 'Whole takes nothing plays any more',
		'storage.looseText':
			'In the open song: its stems were deleted, and the take they came from is still kept.',
		'storage.files': 'Model files',
		'storage.fileCount': { one: '{count} file', other: '{count} files' },
		'storage.filesText':
			'Downloaded once and kept. What you delete is downloaded again when needed.',
		'storage.noFiles': 'Nothing is downloaded yet. That happens with the first song.',
		'storage.showFiles': 'Show the files',
		'storage.old': 'from an earlier version, no longer used',
		'storage.partial': 'not finished',
		'storage.deleteOld': 'Delete the unused ones',
		'storage.deleteAll': 'Delete all',
		'storage.deleteAllTitle': 'Delete all model files?',
		'storage.deleteAllText':
			'{size} in all, Quick song’s too. They are downloaded again when a song needs them.',
		'storage.stretchedText':
			'Sounds fitted to another tempo. They are made again when they are played.',
		'storage.clear': 'Clear',
		'storage.unused': 'Sounds nobody needs',
		'storage.unusedText':
			'Left by deleted takes and songs. The studio tidies up by itself now and then.',
		'storage.tidy': 'Tidy up',
		'storage.freed': '{size} freed.',
		'storage.nothing': 'There was nothing to clear. What is younger than ten minutes stays.',
		'storage.quickText': {
			one: '{count} take on the Quick song page.',
			other: '{count} takes on the Quick song page.'
		},
		'storage.quickOpen': 'Open Quick song',
		'storage.mirror': 'Model mirror',
		'storage.mirrorText':
			'For developers: reads the model files from an address of your own, laid out as <code>{layout}</code>, with CORS and Range. Such files are never kept here.',
		'storage.mirrorAddress': 'Address of the mirror',
		'storage.mirrorUse': 'Use it',
		'storage.mirrorStop': 'Stop using it',
		'storage.mirrorOn': 'The models are read from {url}, not from Hugging Face.',
		'storage.mirrorBad': 'That is no address. It begins with http:// or https://.',

		// language
		'language.label': 'Language of the studio',
		'language.auto': 'As the browser',
		'language.text': 'Style tags and chord names stay as they are: the model reads them.',

		// about
		'about.intro': 'Introduction',
		'about.introText': 'What the studio does, in a few steps.',
		'about.made': 'Made with',
		'about.madeText': 'Other people’s work in the studio, and what they allow.',
		'about.htdemucs': 'splits into 4 stems',
		'about.roformer': 'splits into 6 stems',
		'about.swiftf0': 'finds notes',
		'about.tinyvoca': 'reads English words aloud',
		'about.cmudict': 'how English words are pronounced',
		'about.liltts': 'reads Ukrainian words aloud',
		'about.dataset': 'taught that voice to speak',
		'about.wordstress': 'where Ukrainian words are stressed',
		'about.stretch': 'changes tempo, not pitch',
		'about.onnx': 'runs the splitter, the note finder and the voices',
		'about.fonts': 'typefaces',
		'about.svelte': 'the page itself',
		'about.see': 'see above',
		'about.licences': 'Licences and version',
		'about.source': 'The studio’s own code is under the MIT licence. <source>Source code</source>.'
	},
	sv: {
		title: 'Inställningar',
		search: 'Sök bland inställningarna',
		clearSearch: 'Rensa sökningen',
		found: { one: '{count} inställning hittad', other: '{count} inställningar hittade' },
		nothing: 'Ingen inställning heter ”{query}”',
		nothingText: 'Pröva ett annat ord, eller rensa sökningen så ser du alla.',
		groups: 'Grupper av inställningar',
		reset: 'Återställ till standard',
		resetWhat: 'Återställ till standard: {what}',
		resetAll: 'Återställ alla inställningar',
		resetAllDone:
			'Alla inställningar är tillbaka till standard. Dina låtar och nedladdningar är kvar.',
		mock: 'Sidan öppnades för att prova saker (?mock): testtoner står i stället för modellerna, och inget laddas ner.',
		busy: 'Något håller på att göras. Vänta tills det är klart.',

		'group.place': 'Var låtarna görs',
		'group.model': 'Låtmodell',
		'group.stems': 'Stems och toner',
		'group.making': 'Att göra musik',
		'group.fine': 'Finjustering',
		'group.playing': 'Spela och spela in',
		'group.storage': 'Lagring',
		'group.language': 'Språk',
		'group.about': 'Om',

		'place.browser': 'Den här webbläsaren',
		'place.browserText': 'Använder datorns grafikkort. Inget du skriver lämnar datorn.',
		'place.own': 'Servern på den här datorn',
		'place.ownText': 'Ett program bredvid webbläsaren gör jobbet. Inget du skriver lämnar datorn.',
		'place.remote': 'Fjärrserver',
		'place.server': 'Server',
		'place.server-old': 'Den är för gammal för studion. Välj den här webbläsaren i stället.',
		'place.server-no-model': 'Den har inte modellen du har valt. Ta en annan här nedanför.',
		'place.remoteText':
			'Dina ackord, texter och din stil skickas dit, och musiken den har gjort åt dig. Inspelningar stannar här.',
		'place.card': 'Grafikkort',
		'place.cardUnnamed': 'finns, webbläsaren säger inte vilket',
		'place.cardLooking': 'letar…',
		'place.cardNone': 'inget som webbläsaren kan använda',
		'place.engine': 'Motor',
		'place.models': 'Modeller',
		'place.queue': 'Kö',
		'place.queueFree': 'ledig nu',
		'place.queueRunning': 'en låt görs, ingen väntar',
		'place.queueWaiting': { one: '{count} låt väntar', other: '{count} låtar väntar' },
		'place.longest': 'Längsta låten',
		'place.asking': 'Frågar servern…',
		'place.splitHere':
			'Att dela upp i stems och hitta toner görs i den här webbläsaren, var låtarna än görs.',
		'place.splitThere': 'Servern delar också upp låtar i stems och hittar tonerna i inspelningar.',
		'place.noSplit':
			'Den här webbläsaren kan inte dela upp låtar i stems: en låt från servern kommer som en enda stem. En aktuell Chrome, Edge eller Safari kan.',
		'place.memory': 'Grafikminne',
		'place.memoryText':
			'Modellerna ligger kvar efter en låt, så att nästa börjar fortare. Andra program kan behöva utrymmet.',
		'place.free': 'Frigör det nu',
		'place.fallback':
			'Dess egen motor passar inte grafikkortet: C++-motorn gör låtarna, och det tar längre tid.',
		'place.fallbackMissing':
			'Dess motor passar inte riktigt grafikkortet, och C++-motorn som borde ta över är inte tillgänglig: låtar kan ta längre tid och skilja sig lite.',
		'place.freed': 'Grafikminnet är fritt. Nästa låt läser in modellerna igen.',

		'blood.title': 'Använd datorns egen motor: Blood',
		'blood.text':
			'Blood gör samma låtar med samma modeller utanför webbläsaren: med Metal på Mac, med Vulkan på Linux och Windows. Kör de här två raderna i en kopia av <source>källkoden</source>:',
		'blood.system': 'Datorn den körs på',
		'blood.line': 'Rad {n}',
		'blood.copy': 'Kopiera',
		'blood.copied': 'Kopierat',
		'blood.then':
			'Öppna sedan <address>studion som den visar</address>. Den hittar motorn själv. Den har egna låtar och modeller, så modellerna laddas ner en gång till.',
		'blood.needs.mac':
			'Kräver en Mac med Apple-krets, macOS 15 eller senare, <code>Bun</code>, <code>Blood 0.0.23</code>, <code>CMake</code> och Xcodes kommandoradsverktyg. <help>Mer i anvisningarna</help>.',
		'blood.needs.linux':
			'Kräver ett grafikkort som AMD:s RDNA 3 med Mesas drivrutin, <code>Bun</code>, <code>Blood 0.0.23</code>, <code>Clang</code>, <code>CMake</code>, en C++-kompilator, Vulkans headerfiler och laddare samt <code>glslc</code>. <help>Mer i anvisningarna</help>.',
		'blood.needs.windows':
			'Raderna är för PowerShell. Kräver 64-bitars Windows 10 eller 11, ett grafikkort som AMD:s RDNA 3, <code>Bun</code>, <code>Blood 0.0.23</code>, <code>LLVM</code>, Visual Studios Build Tools för C++ och Vulkan SDK. <help>Mer i anvisningarna</help>.',
		'blood.modified':
			'Blood-motorn är en ändrad version, gjord för det här projektet. Ruach Studios upphovsman har varken gjort eller godkänt den. <source>Dess källkod</source>.',

		'model.song': 'Modell',
		'model.better': 'Bättre',
		'model.betterText': 'Högre kvalitet, tar längre tid.',
		'model.faster': 'Snabbare',
		'model.fasterText':
			'Ungefär en fjärdedel mindre arbete för varje låt, och mindre att ladda ner.',
		'model.weights': 'Vikter',
		'model.weightsText':
			'Samma modell, sparad mer eller mindre exakt. Exaktare filer är större och kräver mer grafikminne.',
		'model.Q6_K': 'Mindre. Kontrollerad mot originalprogrammet.',
		'model.Q8_0': 'Närmare originalet, och större. Mindre prövad här.',
		'model.Q8_0.authors':
			'Närmare originalet, och större. Upphovsmännen rekommenderar den; här är den mindre prövad.',
		'model.q8': '8 bitar: närmare originalet.',
		'model.q4': '4 bitar: mindre, och låter sämre.',
		'model.memory': 'Ungefär {size} grafikminne för en låt på tre minuter',
		'model.usual': 'Standard',
		'model.fits': 'Passar den här datorn',
		'model.tight': 'Kan vara för stor för den här datorn',
		'model.machine': 'Webbläsaren säger att datorn har {gigabytes} GB minne.',
		'model.machineMore': 'Webbläsaren säger att datorn har {gigabytes} GB minne eller mer.',
		'model.machineUnknown':
			'Webbläsaren säger inte hur mycket minne datorn har. Om låtar avbryts med ett meddelande om minne, ta den mindre filen.',
		'model.decoder': 'Avkodare',
		'model.decoderText':
			'Det sista steget: gör det som modellen har målat till ljud som går att höra.',
		'model.map-vae': 'Från dem som gjorde YuE2. Den minsta.',
		'model.rs-x3-v1': 'Ruach Studios första.',
		'model.rs-x3-v2': 'Ruach Studios eget val av de tre.',
		'model.engine': 'Motor',
		'model.engineText':
			'Programmet som kör modellen i den här webbläsaren. Varje motor har egna filer.',
		'model.serverRuns': 'På servern: {weights}, {decoder}. Inget laddas ner här.',
		'model.serverLacks': 'Servern har inte den här.',

		'files.there': 'Nedladdad',
		'files.partly': '{have} av {size} nedladdat',
		'files.none': 'Inte nedladdad än',
		'files.size': 'Storlek',
		'files.delete': 'Ta bort {name} från datorn',
		'files.deleteTitle': 'Ta bort filen?',
		'files.deleteFailed': 'Det gick inte att ta bort. En annan flik kanske använder det.',
		'files.deleteText': '{name} tar {size}. Den laddas ner igen när en låt behöver den.',

		'licence.label': 'Licens: {name}',
		'licence.nonCommercial': 'Endast för icke-kommersiellt bruk',
		'licence.unclear': 'Licens: oklar. Upphovsmannens egna ord:',
		'licence.none': 'Licens: upphovsmännen anger ingen, så fråga dem innan du ger ut eller säljer.',
		'licence.page': 'Dess sida',

		'stems.splitter': 'Uppdelare',
		'stems.splitterText':
			'Tar isär en färdig låt i dess instrument. Låtar som redan är uppdelade förblir som de är.',
		'stems.splitterThere':
			'Tar isär en färdig låt i dess instrument, på servern. Låtar som redan är uppdelade förblir som de är.',
		'stems.htdemucs': '4 stems, snabb',
		'stems.htdemucsText': 'Gitarr, piano och allt annat hamnar tillsammans i Övrigt.',
		'stems.bs-roformer-sw': '6 stems, bättre',
		'stems.bs-roformer-swText':
			'Gitarr och piano kommer för sig. Långsammare, och fyra gånger så mycket att ladda ner.',
		'stems.bs-roformer-swThere': 'Gitarr och piano kommer för sig.',
		'stems.finder': 'Tonhittare',
		'stems.finderText':
			'Skriver ner tonerna i en inspelning eller en stem, en röst eller ett instrument i taget.',
		'stems.finderAway':
			'Skriver ner tonerna i en inspelning eller en stem, en röst eller ett instrument i taget, på servern.',
		'stems.finderThere': 'Följer med studion',
		'stems.finderLicence':
			'Upphovsmannen tillägger att en del av det den har lärt sig av inte får användas kommersiellt, och att det inte är avgjort om det binder modellen.',

		'making.takes': 'Tagningar per tryck',
		'making.takesText': 'Varje tagning tar lika lång tid som den första.',
		'making.song': 'Hela låten',
		'making.sections': 'En del igen',
		'making.stem': 'En stem för sig',
		'making.stemText':
			'I en stem som görs för sig hörs ofta andra ljud också, så flera försök hjälper.',
		'making.clean': 'Rensa en stem som görs för sig',
		'making.cleanText':
			'Kör den genom uppdelaren och behåller bara det som låter som dess eget instrument.',
		'making.strength': 'Styrka i nya låtar',
		'making.strengthText': 'Låtar du har behåller sin egen, på fliken Låt.',
		'making.style': 'Stil',
		'making.styleText': 'Hur noga musiken följer stilraden.',
		'making.lyrics': 'Text',
		'making.lyricsText': 'Högre: fler av orden går att uppfatta. För högt, och bandet tonar bort.',

		'fine.steps': 'Steg',
		'fine.stepsText':
			'Varv över ljudet. Hälften så många tar halva tiden för den här delen, och låter grövre.',
		'fine.stepsServer': 'Servern tar högst {count}.',
		'fine.fast': 'Snabbläge',
		'fine.fastText':
			'Avrundar tal annorlunda för att spara tid. Avstängt blir uträkningarna originalprogrammets, och tagningarna för samma seed likaså.',
		'fine.solver': 'Lösare',
		'fine.solverText': 'Hur varje steg räknas ut.',
		'fine.twice': 'Dubbelt arbete i varje steg.',
		'fine.sampling': 'Sampling',
		'fine.samplingText':
			'Hur fritt musiken dras, 25 gånger i sekunden. Standardvärdena kommer från modellens upphovsmän.',
		'fine.temperature': 'Temperatur',
		'fine.temperatureText': 'Högre: fler överraskningar, och fler misstag.',
		'fine.topP': 'Top-p',
		'fine.topPText': 'Drar bara bland de troligaste valen som tillsammans utgör den här andelen.',
		'fine.topK': 'Top-k',
		'fine.topKText': 'Och bland högst så här många val.',
		'fine.repetition': 'Upprepningsstraff',
		'fine.repetitionText': 'Över 1 blir det mindre troligt att det som nyss spelades kommer igen.',
		'fine.window': 'Straffets fönster',
		'fine.windowText': 'Hur långt bakåt det ser.',
		'fine.seconds': '{value} s',
		'fine.seed': 'Seed',
		'fine.seedText':
			'Talet som en tagning dras ur. Behåll ett, så ger samma tryck på samma låt samma tagningar igen.',
		'fine.seedNew': 'Ny för varje tagning',
		'fine.seedKept': 'Behåll en',
		'fine.seedDraw': 'Dra en annan',

		'playing.input': 'Mikrofon',
		'playing.inputText': 'Används på fliken Spela in, utan de filter som är till för samtal.',
		'playing.inputAsk': 'Namnet syns när du har tillåtit mikrofonen.',
		'playing.inputUsual': 'Systemets val',
		'playing.inputNamed': 'Mikrofon {n}',
		'playing.inputGone': 'Den som användes sist (inte ansluten)',
		'playing.turnOn': 'Slå på',
		'playing.turnOff': 'Stäng av',
		'playing.level': 'Det som kommer in',
		'playing.delay': 'Fördröjning',
		'playing.delayText':
			'Vägen från högtalarna till mikrofonen och tillbaka. Den räknas bort från varje inspelning, så att den hamnar på slaget.',
		'playing.delayMeasured': 'uppmätt för den här mikrofonen',
		'playing.delayGuess': 'webbläsarens gissning, ofta 10 till 30 ms fel',
		'playing.delayClosed': 'Slå på mikrofonen för att mäta den.',
		'playing.measure': 'Mät',
		'playing.measuring': 'Lyssnar…',
		'playing.measureText':
			'Mätningen spelar sex korta ljud: höj högtalarna, eller håll en hörlur mot mikrofonen.',
		'playing.measured': 'Uppmätt: {ms} ms.',
		'playing.notHeard': 'Ljuden hördes inte. Höj högtalarna, eller håll en hörlur mot mikrofonen.',
		'playing.forget': 'Glöm den',
		'playing.monitor': 'Hör dig själv',
		'playing.monitorText': 'Genom studion, lite sent. Bara med hörlurar, annars blir det rundgång.',
		'playing.countIn': 'Inräkning',
		'playing.countInText': 'Takter som klickas innan en inspelning börjar.',
		'playing.preRoll': 'Upptakt ur låten',
		'playing.preRollText': 'Takter av låten som du hör innan en inspelning börjar.',
		'playing.none': 'Ingen',
		'playing.click': 'Metronom',
		'playing.clickText': 'Klickar med när låten spelas. Aldrig i det du exporterar.',
		'playing.clickLevel': 'Ljudstyrka',
		'playing.guide': 'Ackordguide',
		'playing.guideText': 'Enkla instrument spelar dina ackord. Aldrig i det du exporterar.',
		'playing.guideAuto': 'Tills det finns musik',
		'playing.guideOn': 'Alltid',
		'playing.guideOff': 'Aldrig',

		'storage.used': 'Används',
		'storage.room': 'Webbläsaren ger den här platsen ungefär {quota}.',
		'storage.sounds': 'Låtar',
		'storage.models': 'Modeller',
		'storage.stretched': 'Töjda kopior',
		'storage.quick': 'Snabb låt',
		'storage.reading': 'Räknar…',
		'storage.kept': 'Finns kvar tills du tar bort det',
		'storage.keptText': 'Webbläsaren har lovat att inte rensa den här platsen på egen hand.',
		'storage.notKept': 'Webbläsaren kan rensa det',
		'storage.notKeptText':
			'När disken blir full, eller efter veckor utan besök. Be den behålla dina låtar, och spara filer av dem som är viktiga.',
		'storage.unknown':
			'Webbläsaren säger inte om den behåller dina låtar. Spara filer av dem som är viktiga.',
		'storage.ask': 'Be den behålla dem',
		'storage.askNo':
			'Webbläsaren sa nej. Den går ofta med på det när du har använt sidan mer. Spara låtarna som filer så länge.',
		'storage.songs': 'Dina låtar',
		'storage.songCount': { one: '{count} låt', other: '{count} låtar' },
		'storage.songsText': 'Storlekarna gäller ljuden; kopior av en låt delar på dem.',
		'storage.saveAll': 'Spara alla som filer',
		'storage.saveAllText':
			'En ZIP med en fil för varje låt. Packa upp den, så öppnar vilken studio som helst dem.',
		'storage.saving': 'Packar: {done} av {count}',
		'storage.saved': { one: '{count} låt sparad.', other: '{count} låtar sparade.' },
		'storage.savedDamaged': {
			one: '{count} låt sparad. Några ljud saknas: {names}.',
			other: '{count} låtar sparade. Några ljud saknas: {names}.'
		},
		'storage.saveFailed': 'Låtarna kunde inte packas.',
		'storage.open': 'öppen nu',
		'storage.deleteSong': 'Ta bort {name}',
		'storage.showSongs': 'Visa låtarna',
		'storage.loose': 'Hela tagningar som inget spelar längre',
		'storage.looseText':
			'I den öppna låten: deras stems är borttagna, men tagningen de kom ur finns kvar.',
		'storage.files': 'Modellfiler',
		'storage.fileCount': { one: '{count} fil', other: '{count} filer' },
		'storage.filesText':
			'Laddas ner en gång och sparas. Det du tar bort laddas ner igen vid behov.',
		'storage.noFiles': 'Inget är nedladdat än. Det sker med den första låten.',
		'storage.showFiles': 'Visa filerna',
		'storage.old': 'från en tidigare version, används inte längre',
		'storage.partial': 'inte klar',
		'storage.deleteOld': 'Ta bort de oanvända',
		'storage.deleteAll': 'Ta bort alla',
		'storage.deleteAllTitle': 'Ta bort alla modellfiler?',
		'storage.deleteAllText':
			'{size} tillsammans, även Snabb låts. De laddas ner igen när en låt behöver dem.',
		'storage.stretchedText': 'Ljud som anpassats till ett annat tempo. De görs om när de spelas.',
		'storage.clear': 'Rensa',
		'storage.unused': 'Ljud som ingen behöver',
		'storage.unusedText': 'Efter borttagna tagningar och låtar. Studion städar själv då och då.',
		'storage.tidy': 'Städa',
		'storage.freed': '{size} frigjort.',
		'storage.nothing': 'Det fanns inget att rensa. Det som är yngre än tio minuter får vara kvar.',
		'storage.quickText': {
			one: '{count} tagning på sidan Snabb låt.',
			other: '{count} tagningar på sidan Snabb låt.'
		},
		'storage.quickOpen': 'Öppna Snabb låt',
		'storage.mirror': 'Modellspegel',
		'storage.mirrorText':
			'För utvecklare: läser modellfilerna från en egen adress, ordnade som <code>{layout}</code>, med CORS och Range. Sådana filer sparas aldrig här.',
		'storage.mirrorAddress': 'Spegelns adress',
		'storage.mirrorUse': 'Använd den',
		'storage.mirrorStop': 'Sluta använda den',
		'storage.mirrorOn': 'Modellerna läses från {url}, inte från Hugging Face.',
		'storage.mirrorBad': 'Det är ingen adress. Den börjar med http:// eller https://.',

		'language.label': 'Studions språk',
		'language.auto': 'Som webbläsaren',
		'language.text': 'Stiltaggar och ackordnamn förblir som de är: modellen läser dem.',

		'about.intro': 'Introduktion',
		'about.introText': 'Vad studion gör, i några steg.',
		'about.made': 'Gjord med',
		'about.madeText': 'Andras arbete i studion, och vad de tillåter.',
		'about.htdemucs': 'delar upp i 4 stems',
		'about.roformer': 'delar upp i 6 stems',
		'about.swiftf0': 'hittar toner',
		'about.tinyvoca': 'läser upp engelska ord',
		'about.cmudict': 'hur engelska ord uttalas',
		'about.liltts': 'läser upp ukrainska ord',
		'about.dataset': 'lärde den rösten att tala',
		'about.wordstress': 'var ukrainska ord betonas',
		'about.stretch': 'ändrar tempo, inte tonhöjd',
		'about.onnx': 'kör uppdelaren, tonhittaren och rösterna',
		'about.fonts': 'typsnitt',
		'about.svelte': 'själva sidan',
		'about.see': 'se ovan',
		'about.licences': 'Licenser och version',
		'about.source': 'Studions egen kod har MIT-licensen. <source>Källkod</source>.'
	},
	uk: {
		title: 'Налаштування',
		search: 'Пошук налаштувань',
		clearSearch: 'Очистити пошук',
		found: {
			one: 'Знайдено {count} налаштування',
			few: 'Знайдено {count} налаштування',
			many: 'Знайдено {count} налаштувань',
			other: 'Знайдено {count} налаштування'
		},
		nothing: 'Немає налаштування з назвою «{query}»',
		nothingText: 'Спробуйте інше слово або очистьте пошук, щоб побачити всі.',
		groups: 'Групи налаштувань',
		reset: 'Повернути типові',
		resetWhat: 'Повернути типові значення: {what}',
		resetAll: 'Скинути всі налаштування',
		resetAllDone: 'Усі налаштування знову типові. Ваші пісні й завантаження на місці.',
		mock: 'Сторінку відкрито для проби (?mock): замість моделей звучать тестові тони, і нічого не завантажується.',
		busy: 'Зараз щось створюється. Зачекайте, доки буде готово.',

		'group.place': 'Де створюються пісні',
		'group.model': 'Модель пісень',
		'group.stems': 'Стеми й ноти',
		'group.making': 'Створення',
		'group.fine': 'Тонке налаштування',
		'group.playing': 'Відтворення й запис',
		'group.storage': 'Сховище',
		'group.language': 'Мова',
		'group.about': 'Про студію',

		'place.browser': 'Цей браузер',
		'place.browserText':
			'Працює на відеокарті цього компʼютера. Ніщо з написаного вами його не залишає.',
		'place.own': 'Сервер на цьому компʼютері',
		'place.ownText':
			'Роботу виконує програма поруч із браузером. Ніщо з написаного вами не залишає компʼютера.',
		'place.remote': 'Віддалений сервер',
		'place.server': 'Сервер',
		'place.server-old': 'Він застарий для студії. Виберіть натомість цей браузер.',
		'place.server-no-model': 'На ньому немає вибраної вами моделі. Візьміть іншу нижче.',
		'place.remoteText':
			'Туди надсилаються ваші акорди, слова й стиль, а також музика, яку він для вас створив. Записи залишаються тут.',
		'place.card': 'Відеокарта',
		'place.cardUnnamed': 'є, але браузер її не називає',
		'place.cardLooking': 'пошук…',
		'place.cardNone': 'немає такої, яку міг би використати браузер',
		'place.engine': 'Рушій',
		'place.models': 'Моделі',
		'place.queue': 'Черга',
		'place.queueFree': 'зараз вільно',
		'place.queueRunning': 'створюється одна пісня, ніхто не чекає',
		'place.queueWaiting': {
			one: 'чекає {count} пісня',
			few: 'чекають {count} пісні',
			many: 'чекають {count} пісень',
			other: 'чекають {count} пісні'
		},
		'place.longest': 'Найдовша пісня',
		'place.asking': 'Запит до сервера…',
		'place.splitHere':
			'Поділ на стеми й пошук нот відбуваються в цьому браузері, хоч де створюються пісні.',
		'place.splitThere': 'Сервер також ділить пісні на стеми й знаходить ноти в записах.',
		'place.noSplit':
			'Цей браузер не може ділити пісні на стеми: пісня із сервера приходить одним стемом. Сучасні Chrome, Edge чи Safari можуть.',
		'place.memory': 'Памʼять відеокарти',
		'place.memoryText':
			'Після пісні моделі залишаються в памʼяті, щоб наступна почалася швидше. Місце може знадобитися іншим програмам.',
		'place.free': 'Звільнити зараз',
		'place.fallback':
			'Його власний рушій не підходить до відеокарти: пісні створює рушій на C++, і це триває довше.',
		'place.fallbackMissing':
			'Його рушій не зовсім підходить до відеокарти, а рушій на C++, який мав би його замінити, недоступний: пісні можуть створюватися довше й трохи відрізнятися.',
		'place.freed': 'Памʼять відеокарти вільна. Наступна пісня знову завантажить у неї моделі.',

		'blood.title': 'Власний рушій компʼютера: Blood',
		'blood.text':
			'Blood створює ті самі пісні тими самими моделями поза браузером: через Metal на Mac, через Vulkan на Linux і Windows. У копії <source>вихідного коду</source> виконайте ці два рядки:',
		'blood.system': 'Компʼютер, на якому він працює',
		'blood.line': 'Рядок {n}',
		'blood.copy': 'Копіювати',
		'blood.copied': 'Скопійовано',
		'blood.then':
			'Потім відкрийте <address>студію, яку він показує</address>: вона знайде рушій сама. У неї власні пісні й моделі, тож моделі завантажаться ще раз.',
		'blood.needs.mac':
			'Потрібні Mac із процесором Apple, macOS 15 або новіша, <code>Bun</code>, <code>Blood 0.0.23</code>, <code>CMake</code> і Xcode Command Line Tools. <help>Докладніше в інструкції</help>.',
		'blood.needs.linux':
			'Потрібні відеокарта на зразок AMD RDNA 3 із драйвером Mesa, <code>Bun</code>, <code>Blood 0.0.23</code>, <code>Clang</code>, <code>CMake</code>, компілятор C++, заголовки й завантажувач Vulkan та <code>glslc</code>. <help>Докладніше в інструкції</help>.',
		'blood.needs.windows':
			'Рядки призначені для PowerShell. Потрібні 64-розрядна Windows 10 або 11, відеокарта на зразок AMD RDNA 3, <code>Bun</code>, <code>Blood 0.0.23</code>, <code>LLVM</code>, Visual Studio Build Tools для C++ і Vulkan SDK. <help>Докладніше в інструкції</help>.',
		'blood.modified':
			'Рушій Blood є зміненою версією, зробленою для цього проєкту. Автор Ruach Studio її не створював і не схвалював. <source>Її вихідний код</source>.',

		'model.song': 'Модель',
		'model.better': 'Краща',
		'model.betterText': 'Вища якість, але довше.',
		'model.faster': 'Швидша',
		'model.fasterText': 'Приблизно на чверть менше роботи на кожну пісню й менший файл.',
		'model.weights': 'Ваги',
		'model.weightsText':
			'Та сама модель, збережена більш чи менш точно. Точніші файли більші й потребують більше памʼяті відеокарти.',
		'model.Q6_K': 'Менші. Перевірені за оригінальною програмою.',
		'model.Q8_0': 'Ближчі до оригіналу й більші. Тут менше перевірені.',
		'model.Q8_0.authors':
			'Ближчі до оригіналу й більші. Їх радять автори моделі; тут вони менше перевірені.',
		'model.q8': '8 бітів: ближчі до оригіналу.',
		'model.q4': '4 біти: менші, але звучать гірше.',
		'model.memory': 'Приблизно {size} памʼяті відеокарти на пісню в три хвилини',
		'model.usual': 'Типово',
		'model.fits': 'Підходить цьому компʼютеру',
		'model.tight': 'Може бути завеликою для цього компʼютера',
		'model.machine': 'Браузер повідомляє, що компʼютер має {gigabytes} ГБ памʼяті.',
		'model.machineMore': 'Браузер повідомляє, що компʼютер має {gigabytes} ГБ памʼяті або більше.',
		'model.machineUnknown':
			'Браузер не повідомляє, скільки памʼяті має компʼютер. Якщо створення пісень переривається через памʼять, візьміть менший файл.',
		'model.decoder': 'Декодер',
		'model.decoderText':
			'Останній крок: перетворює намальоване моделлю на звук, який можна почути.',
		'model.map-vae': 'Від творців YuE2. Найменший.',
		'model.rs-x3-v1': 'Перший від Ruach Studio.',
		'model.rs-x3-v2': 'Із трьох його обирає сама Ruach Studio.',
		'model.engine': 'Рушій',
		'model.engineText':
			'Програма, що виконує модель у цьому браузері. Кожен рушій має власні файли.',
		'model.serverRuns': 'На сервері: {weights}, {decoder}. Тут нічого не завантажується.',
		'model.serverLacks': 'На сервері її немає.',

		'files.there': 'Завантажено',
		'files.partly': 'Завантажено {have} з {size}',
		'files.none': 'Ще не завантажено',
		'files.size': 'Розмір',
		'files.delete': 'Видалити {name} із цього компʼютера',
		'files.deleteTitle': 'Видалити файл?',
		'files.deleteFailed': 'Не вдалося видалити. Можливо, файл використовує інша вкладка.',
		'files.deleteText': '{name} займає {size}. Коли він знадобиться пісні, завантажиться знову.',

		'licence.label': 'Ліцензія: {name}',
		'licence.nonCommercial': 'Лише для некомерційного використання',
		'licence.unclear': 'Ліцензія: чітко не визначена. Слова самого автора:',
		'licence.none':
			'Ліцензія: автори її не вказали, тож запитайте їх, перш ніж видавати чи продавати.',
		'licence.page': 'Її сторінка',

		'stems.splitter': 'Поділ на стеми',
		'stems.splitterText':
			'Розбирає готову пісню на інструменти. Уже поділені пісні залишаються такими, як є.',
		'stems.splitterThere':
			'Розбирає готову пісню на інструменти на сервері. Уже поділені пісні залишаються такими, як є.',
		'stems.htdemucs': '4 стеми, швидко',
		'stems.htdemucsText': 'Гітара, фортепіано й решта залишаються разом у стемі «Інше».',
		'stems.bs-roformer-sw': '6 стемів, краще',
		'stems.bs-roformer-swText':
			'Гітара й фортепіано виходять окремо. Повільніше, і файл учетверо більший.',
		'stems.bs-roformer-swThere': 'Гітара й фортепіано виходять окремо.',
		'stems.finder': 'Пошук нот',
		'stems.finderText': 'Записує ноти із запису або стема: по одному голосу чи інструменту за раз.',
		'stems.finderAway':
			'Записує ноти із запису або стема на сервері: по одному голосу чи інструменту за раз.',
		'stems.finderThere': 'Входить до студії',
		'stems.finderLicence':
			'Автор додає, що частина матеріалу, на якому навчено модель, не дозволяє комерційного використання, і ще не вирішено, чи поширюється це на саму модель.',

		'making.takes': 'Дублів за одне натискання',
		'making.takesText': 'Кожен дубль триває стільки ж, як перший.',
		'making.song': 'Уся пісня',
		'making.sections': 'Частина наново',
		'making.stem': 'Стем окремо',
		'making.stemText':
			'У стемі, створеному окремо, часто чути й інші звуки, тож допомагають кілька спроб.',
		'making.clean': 'Очищати стем, створений окремо',
		'making.cleanText':
			'Пропускає його через поділ на стеми й залишає тільки те, що схоже на його інструмент.',
		'making.strength': 'Сила в нових піснях',
		'making.strengthText': 'Наявні пісні зберігають свою, на вкладці «Пісня».',
		'making.style': 'Стиль',
		'making.styleText': 'Наскільки точно музика тримається рядка стилю.',
		'making.lyrics': 'Слова',
		'making.lyricsText': 'Що вище, то більше слів можна розібрати. Якщо зависоко, гурт стихає.',

		'fine.steps': 'Кроки',
		'fine.stepsText':
			'Проходи по звуку. Удвічі менше кроків: удвічі швидше на цьому етапі й грубіший звук.',
		'fine.stepsServer': 'Сервер приймає щонайбільше {count}.',
		'fine.fast': 'Швидкий режим',
		'fine.fastText':
			'Інакше округлює числа, щоб заощадити час. Без нього обчислення такі, як в оригінальній програмі, і дублі для того самого сіда теж.',
		'fine.solver': 'Розвʼязувач',
		'fine.solverText': 'Як обчислюється кожен крок.',
		'fine.twice': 'Удвічі більше роботи на кожному кроці.',
		'fine.sampling': 'Семплінг',
		'fine.samplingText':
			'Наскільки вільно добирається музика, 25 разів на секунду. Типові значення визначили автори моделі.',
		'fine.temperature': 'Температура',
		'fine.temperatureText': 'Що вища, то більше несподіванок і помилок.',
		'fine.topP': 'Top-p',
		'fine.topPText': 'Вибирає лише з найімовірніших варіантів, які разом становлять цю частку.',
		'fine.topK': 'Top-k',
		'fine.topKText': 'І не більше ніж із такої кількості варіантів.',
		'fine.repetition': 'Штраф за повтори',
		'fine.repetitionText': 'Якщо понад 1, щойно зігране рідше повторюється.',
		'fine.window': 'Вікно штрафу',
		'fine.windowText': 'Як далеко назад він дивиться.',
		'fine.seconds': '{value} с',
		'fine.seed': 'Сід',
		'fine.seedText':
			'Число, з якого виводиться дубль. Залиште одне, і те саме натискання в тій самій пісні дасть ті самі дублі.',
		'fine.seedNew': 'Новий для кожного дубля',
		'fine.seedKept': 'Залишити один',
		'fine.seedDraw': 'Узяти інший',

		'playing.input': 'Мікрофон',
		'playing.inputText': 'Для вкладки «Запис», без фільтрів, призначених для дзвінків.',
		'playing.inputAsk': 'Назва зʼявиться, коли ви дозволите мікрофон.',
		'playing.inputUsual': 'Вибір системи',
		'playing.inputNamed': 'Мікрофон {n}',
		'playing.inputGone': 'Останній використаний (не підʼєднано)',
		'playing.turnOn': 'Увімкнути',
		'playing.turnOff': 'Вимкнути',
		'playing.level': 'Що надходить',
		'playing.delay': 'Затримка',
		'playing.delayText':
			'Шлях від колонок до мікрофона й назад. Її вираховують із кожного запису, щоб він потрапляв у долю.',
		'playing.delayMeasured': 'виміряно для цього мікрофона',
		'playing.delayGuess': 'припущення браузера, часто з похибкою 10–30 мс',
		'playing.delayClosed': 'Щоб виміряти її, увімкніть мікрофон.',
		'playing.measure': 'Виміряти',
		'playing.measuring': 'Слухає…',
		'playing.measureText':
			'Під час вимірювання звучать шість коротких звуків: зробіть колонки гучнішими або піднесіть навушник до мікрофона.',
		'playing.measured': 'Виміряно: {ms} мс.',
		'playing.notHeard':
			'Звуків не почуто. Зробіть колонки гучнішими або піднесіть навушник до мікрофона.',
		'playing.forget': 'Забути',
		'playing.monitor': 'Чути себе',
		'playing.monitorText':
			'Через студію, з невеликим запізненням. Лише в навушниках, інакше буде свист.',
		'playing.countIn': 'Відлік',
		'playing.countInText': 'Скільки тактів клацає метроном перед записом.',
		'playing.preRoll': 'Розгін',
		'playing.preRollText': 'Скільки тактів пісні ви чуєте перед записом.',
		'playing.none': 'Без',
		'playing.click': 'Метроном',
		'playing.clickText': 'Клацає, доки грає пісня. В експорт не потрапляє.',
		'playing.clickLevel': 'Гучність',
		'playing.guide': 'Супровід акордами',
		'playing.guideText': 'Прості інструменти грають ваші акорди. В експорт не потрапляє.',
		'playing.guideAuto': 'Доки немає музики',
		'playing.guideOn': 'Завжди',
		'playing.guideOff': 'Ніколи',

		'storage.used': 'Зайнято',
		'storage.room': 'Браузер дає цьому сайту приблизно {quota}.',
		'storage.sounds': 'Пісні',
		'storage.models': 'Моделі',
		'storage.stretched': 'Розтягнуті копії',
		'storage.quick': 'Швидка пісня',
		'storage.reading': 'Підрахунок…',
		'storage.kept': 'Зберігається, доки ви не видалите',
		'storage.keptText': 'Браузер пообіцяв не очищати цей сайт сам.',
		'storage.notKept': 'Браузер може це видалити',
		'storage.notKeptText':
			'Коли на диску забракне місця або після кількох тижнів без відвідин. Попросіть його зберегти ваші пісні, а важливі збережіть у файли.',
		'storage.unknown':
			'Браузер не повідомляє, чи збереже він ваші пісні. Важливі збережіть у файли.',
		'storage.ask': 'Попросити зберегти',
		'storage.askNo':
			'Браузер відмовив. Він часто погоджується, коли ви довше користуєтеся сторінкою. Доти зберігайте пісні у файли.',
		'storage.songs': 'Ваші пісні',
		'storage.songCount': {
			one: '{count} пісня',
			few: '{count} пісні',
			many: '{count} пісень',
			other: '{count} пісні'
		},
		'storage.songsText': 'Вказано розмір звуків; копії пісні мають їх спільними.',
		'storage.saveAll': 'Зберегти всі у файли',
		'storage.saveAllText':
			'Один ZIP із файлом для кожної пісні. Розпакуйте його, і файли відкриє будь-яка студія.',
		'storage.saving': 'Пакування: {done} з {count}',
		'storage.saved': {
			one: 'Збережено {count} пісню.',
			few: 'Збережено {count} пісні.',
			many: 'Збережено {count} пісень.',
			other: 'Збережено {count} пісні.'
		},
		'storage.savedDamaged': {
			one: 'Збережено {count} пісню. Бракує деяких звуків: {names}.',
			few: 'Збережено {count} пісні. Бракує деяких звуків: {names}.',
			many: 'Збережено {count} пісень. Бракує деяких звуків: {names}.',
			other: 'Збережено {count} пісні. Бракує деяких звуків: {names}.'
		},
		'storage.saveFailed': 'Не вдалося спакувати пісні.',
		'storage.open': 'зараз відкрита',
		'storage.deleteSong': 'Видалити {name}',
		'storage.showSongs': 'Показати пісні',
		'storage.loose': 'Цілі дублі, яких уже ніщо не грає',
		'storage.looseText':
			'У відкритій пісні: їхні стеми видалено, а сам дубль, з якого вони вийшли, ще зберігається.',
		'storage.files': 'Файли моделей',
		'storage.fileCount': {
			one: '{count} файл',
			few: '{count} файли',
			many: '{count} файлів',
			other: '{count} файлу'
		},
		'storage.filesText':
			'Завантажуються один раз і зберігаються. Видалене завантажиться знову, коли знадобиться.',
		'storage.noFiles': 'Ще нічого не завантажено. Це станеться з першою піснею.',
		'storage.showFiles': 'Показати файли',
		'storage.old': 'від попередньої версії, більше не потрібен',
		'storage.partial': 'не завершено',
		'storage.deleteOld': 'Видалити непотрібні',
		'storage.deleteAll': 'Видалити всі',
		'storage.deleteAllTitle': 'Видалити всі файли моделей?',
		'storage.deleteAllText':
			'Разом {size}, зокрема для «Швидкої пісні». Коли вони знадобляться, завантажаться знову.',
		'storage.stretchedText':
			'Звуки, підігнані під інший темп. Під час відтворення створюються знову.',
		'storage.clear': 'Очистити',
		'storage.unused': 'Звуки, які нікому не потрібні',
		'storage.unusedText':
			'Залишилися від видалених дублів і пісень. Час від часу студія прибирає сама.',
		'storage.tidy': 'Прибрати',
		'storage.freed': 'Звільнено {size}.',
		'storage.nothing': 'Прибирати не було чого. Те, чому менше десяти хвилин, залишається.',
		'storage.quickText': {
			one: '{count} дубль на сторінці «Швидка пісня».',
			few: '{count} дублі на сторінці «Швидка пісня».',
			many: '{count} дублів на сторінці «Швидка пісня».',
			other: '{count} дубля на сторінці «Швидка пісня».'
		},
		'storage.quickOpen': 'Відкрити «Швидку пісню»',
		'storage.mirror': 'Дзеркало моделей',
		'storage.mirrorText':
			'Для розробників: читає файли моделей із вашої адреси, впорядковані як <code>{layout}</code>, з CORS і Range. Такі файли тут не зберігаються.',
		'storage.mirrorAddress': 'Адреса дзеркала',
		'storage.mirrorUse': 'Застосувати',
		'storage.mirrorStop': 'Більше не використовувати',
		'storage.mirrorOn': 'Моделі читаються з {url}, а не з Hugging Face.',
		'storage.mirrorBad': 'Це не адреса. Вона починається з http:// або https://.',

		'language.label': 'Мова студії',
		'language.auto': 'Як у браузері',
		'language.text': 'Теги стилю й назви акордів не перекладаються: їх читає модель.',

		'about.intro': 'Знайомство',
		'about.introText': 'Що вміє студія, за кілька кроків.',
		'about.made': 'Зроблено з',
		'about.madeText': 'Чужа праця в студії та що дозволяють її автори.',
		'about.htdemucs': 'ділить на 4 стеми',
		'about.roformer': 'ділить на 6 стемів',
		'about.swiftf0': 'знаходить ноти',
		'about.tinyvoca': 'читає англійські слова вголос',
		'about.cmudict': 'вимова англійських слів',
		'about.liltts': 'читає українські слова вголос',
		'about.dataset': 'навчив цей голос говорити',
		'about.wordstress': 'наголоси українських слів',
		'about.stretch': 'змінює темп, а не висоту',
		'about.onnx': 'виконує поділ на стеми, пошук нот і голоси',
		'about.fonts': 'шрифти',
		'about.svelte': 'сама сторінка',
		'about.see': 'див. вище',
		'about.licences': 'Ліцензії та версія',
		'about.source': 'Власний код студії має ліцензію MIT. <source>Вихідний код</source>.'
	}
});
