// Svenska. Meningsversaler och du-tilltal. Termer: låt, låttext, stilrad, tagg, noter (the ABC
// score), ackord, tagning (take), seed, styrning (guidance), sampling, musiktokens, musiktornet /
// ljudtornet, avkodare, vikter, motor, förinställning, lösare, anrop (network evaluations).
// Stiltaggar och sektionstaggar skrivs på engelska: modellen läser dem.

import type { ExternalCatalog } from './external';
import type { Dictionary } from './messages';

export const sv: Dictionary<'one' | 'other'> = {
	'meta.title': 'YuE2 Studio · ett gratis alternativ till Suno på din egen dator',
	'meta.description':
		'Ett gratis musikprogram i webbläsaren. Skriv ackord och text, låt modellen spela och sjunga dem, arbeta med varje stem, spela in eget och mixa. Inget konto och ingen uppladdning.',
	'meta.quickTitle': 'Snabb låt · YuE2: en hel låt av din text och en stil',
	'meta.quickDescription':
		'Gör hela låtar med sång utifrån din text och en stil, gratis och på din egen dator. Inget konto och ingen uppladdning: YuE2-modellen körs direkt i webbläsaren.',

	'top.studio': 'Studion',
	'top.mode': 'Läge',
	'top.simple': 'Enkel',
	'top.pro': 'Pro',
	'top.language': 'Språk',
	'top.languageAuto': 'Automatiskt ({language})',

	'about.quick': 'Snabb låt',
	'about.line1': 'Från ackord och text',
	'about.line2': 'till färdig mix.',
	'about.lede':
		'YuE2 Studio är ett gratis musikprogram som körs på din egen dator. Skriv låten, låt modellen spela och sjunga den och arbeta sedan med varje stem tills den är din. Modellen laddas ned en gång, och inget du skriver lämnar din dator.',
	'about.tabs': 'Fem flikar, i den ordning en låt blir till',
	'about.tabSong': 'Låt',
	'about.tabSongText':
		'Sektioner, ackord, text och stil. Hör ackorden medan du väljer dem, och se vilka rader som är för långa att sjunga.',
	'about.tabStems': 'Stems',
	'about.tabStemsText':
		'Modellen spelar hela bandet, och du får det som separata stems. Gör om en av dem, eller bara en sektion av den, och välj mellan tagningarna.',
	'about.tabRecord': 'Spela in',
	'about.tabRecordText':
		'Sjung eller spela till låten, eller hämta in en ljudfil eller MIDI. Inspelningen blir en stem som de andra.',
	'about.tabLevels': 'Nivåer',
	'about.tabLevelsText':
		'En regel för varje stem: hur starkt, hur långt åt vänster eller höger, tystad eller ensam.',
	'about.tabExport': 'Export',
	'about.tabExportText':
		'Den färdiga mixen som WAV eller MP3, varje stem för sig, ackorden som MIDI.',
	'about.quickTitle': 'Vill du bara ha en låt?',
	'about.quickText':
		'Snabb låt gör en hel låt av din text och en stil. Det finns inget att redigera.',
	'about.quickLink': 'Öppna Snabb låt',
	'about.needsTitle': 'Det här behövs',
	'about.needs':
		'En dator och en webbläsare med WebGPU: en ny version av Chrome, Edge eller Safari. Bäst går det med ett grafikkort på minst 8 GB. Modellen är 3–5 GB att ladda ned, bara första gången.',
	'about.noScript': 'Studion behöver JavaScript. Slå på det för den här sidan och ladda om den.',
	'about.failed': 'Studion kunde inte laddas. Kontrollera anslutningen och försök igen.',
	'about.tryAgain': 'Försök igen',

	'hero.line1': 'Musikgenerering med sång,',
	'hero.line2': 'gratis och lokalt.',
	'hero.lede':
		'Ett gratis alternativ till Suno som körs på din egen dator. Skriv en text och en stil, så får du en hel låt med sång. Modellen laddas ned en gång, och inget du skriver lämnar din dator.',

	'notice.noGpu': 'Den här webbläsaren kan inte köra modellen.',
	'notice.mirror': '<b>Modellfilerna hämtas från en spegel:</b> <url/>, inte från Hugging Face.',
	'notice.useHf': 'Använd Hugging Face',
	'notice.noGpuRemote': 'Du kan ändå skapa låtar på fjärrservern: välj den under Modell.',
	'notice.shared':
		'<b>En delad låt finns i formuläret,</b> med sina seeds och inställningar. Skapa låten för att höra den.',
	'notice.sharedFastOn': 'Snabbläget är på, som när låten skapades.',
	'notice.sharedFastOff': 'Snabbläget är av, som när låten skapades.',
	'notice.sharedOther':
		'Den skapades med {made}, som den här sidan inte kan köra, så låten blir en annan.',
	'notice.sharedRemote':
		'Den skapades på fjärrservern: välj den under Modell för att skapa den där igen.',
	'notice.sharedSimple':
		'<b>En delad låt finns i formuläret.</b> Enkelt läge gör nya tagningar: byt till Pro för att skapa den här igen.',
	'notice.sharedMusic': 'Musiken följer med länken: ändrar du formuläret skrivs ny musik.',
	'notice.sharedServer':
		'Fjärrservern skulle skapa den med {made}, så låten blir en annan: välj Den här enheten under Modell för att skapa den som den var.',
	'notice.sharedUndo': 'Ångra',
	'notice.sharedBroken':
		'Delningslänken går inte att läsa. Den kan vara avklippt eller komma från en nyare version av sidan.',
	'notice.dismiss': 'Stäng',

	'dock.working': 'Arbetar…',
	'dock.makeFromScore': 'Skapa låten från noterna',
	'dock.make': 'Skapa låten',
	'dock.newTakes': 'Inga två tagningar blir likadana.',
	'dock.seedsKept': 'Seeds från formuläret behålls.',
	'dock.seedsNew': 'Nya seeds vid varje körning.',
	'dock.time': 'En minut musik tar flera minuter med grafikkortet i en bärbar dator.',
	'dock.firstRun': 'Första låten tar en stund: modellen laddas ned först, bara en gång.',

	'takes.title': 'Dina tagningar',
	'how.title': 'Så fungerar det',
	'how.scoreTitle': 'Noterna.',
	'how.score':
		'Musiktornet skriver noter till din låt i ABC-format: tonart, taktart, tempo, sektioner, melodi och ackord.',
	'how.tokensTitle': 'Musiktokens.',
	'how.tokens':
		'Styrt av stilen, texten och sina egna noter skriver det {rate} tokens per sekund musik.',
	'how.soundTitle': 'Ljudet.',
	'how.sound':
		'Ljudtornet målar ljudet utifrån dem, och avkodaren renderar det som stereo i 48 kHz.',
	'how.scoreSimple':
		'Först komponerar modellen noter till din låt: tonart, tempo, sektioner, melodi och ackord.',
	'how.musicTitle': 'Musiken.',
	'how.musicSimple': 'Sedan skriver den själva musiken utifrån din stil, din text och noterna.',
	'how.soundSimple':
		'Sist gör den om musiken till ljud: din färdiga låt, klar att spela och ladda ned.',
	'how.note':
		'Allt körs på din dator, och inget laddas upp. Modellen (3–5 GB) laddas ned första gången och sparas sedan. Bäst går det med ett grafikkort på minst 8 GB och en ny version av Chrome, Edge eller Safari.',
	footer:
		'Modeller: <ftw/> av Ruach Studio (CC BY-NC-SA 4.0) och <map/> av m-a-p (CC BY-NC 4.0); avkodare av m-a-p och Ruach Studio (CC BY-NC 4.0). Endast för icke-kommersiellt bruk. Pipelinen är portad från <cpp/> (MIT). Modellerna laddas ned från Hugging Face.',
	'footer.blood':
		'Blood-motorn på den här servern är en ändrad version, gjord för det här projektet. Ruach Studios upphovsman har varken gjort eller godkänt den. <source>Dess källkod</source>.',
	'footer.mp3':
		'MP3-exporten använder <lame>LAME</lame> (<lgpl>LGPL</lgpl>, <source>källkod</source>).',
	'footer.private': 'Inget du skriver skickas någonstans.',
	'footer.version': 'Version <commit/>.',

	'compose.region': 'Låt',
	'compose.title': 'Din låt',
	'compose.inspiration': 'Sök inspiration',
	'compose.inspirationPlaceholder': 'Sök inspiration…',
	'compose.inspirationLanguage': 'Sjungs på',
	'compose.inspirationAllLanguages': 'Alla språk',
	'compose.inspirationResults': 'Låtar',
	'compose.inspirationBrowse': {
		one: '{count} låt att utgå från. Sök på genre, stämning eller ett ord ur texten.',
		other: '{count} låtar att utgå från. Sök på genre, stämning eller ett ord ur texten.'
	},
	'compose.inspirationMatches': { one: '{count} låt', other: '{count} låtar' },
	'compose.inspirationMore': {
		one: '{count} till: lägg till ett ord för att smalna av sökningen',
		other: '{count} till: lägg till ett ord för att smalna av sökningen'
	},
	'compose.inspirationNone':
		'Ingen låt matchar. Prova en genre, en stämning eller ett ord ur texten.',
	'compose.inspirationAi': 'Alla de här låtarna är skrivna av AI, för den här appen.',
	'compose.inspirationLoading': 'Hämtar låtar…',
	'compose.inspirationFailed':
		'Låtarna kunde inte hämtas. Kontrollera anslutningen och försök igen.',
	'compose.style': 'Stil',
	'compose.browseTags': 'Bläddra bland taggar',
	'compose.hideTags': 'Dölj taggar',
	'compose.styleHint':
		'Börja med språket (eller <em>Instrumental</em>), sedan genre, röst, instrument, stämning, tonart och BPM. Skriv taggarna på engelska och skilj dem åt med kommatecken; alla ord fungerar.',
	'compose.vocabHint': {
		one: 'Förslagen och antalen kommer från den <link>{count} låt</link> som YuE2-RS-FTW-4.6B tränades på: ett ord som modellen har stött på ofta är ett ord den förstår.',
		other:
			'Förslagen och antalen kommer från de <link>{count} låtar</link> som YuE2-RS-FTW-4.6B tränades på: ett ord som modellen har stött på ofta är ett ord den förstår.'
	},
	'compose.vocabHintSimple': {
		one: 'Förslagen och antalen kommer från den <link>{count} låt</link> som modellen har lärt sig av: ett ord som den har hört ofta är ett ord den förstår.',
		other:
			'Förslagen och antalen kommer från de <link>{count} låtar</link> som modellen har lärt sig av: ett ord som den har hört ofta är ett ord den förstår.'
	},
	'compose.wordGroups': 'Grupper av stilord',
	'compose.trainingTracks': {
		one: '{count} låt i träningsdatan',
		other: '{count} låtar i träningsdatan'
	},
	'compose.lyrics': 'Låttext',
	'compose.sections': { one: '{count} sektion', other: '{count} sektioner' },
	'compose.sungLines': { one: '{count} sjungen rad', other: '{count} sjungna rader' },
	'compose.insertTag': 'Infoga en sektionstagg',
	'compose.lyricsPlaceholder':
		'[Verse]\nEn sjungen fras per rad\n\n[Chorus]\n…\n\nLämna tomt för en instrumental låt.',
	'compose.lyricsHint':
		'Sektionstaggarna skrivs på engelska, oavsett språk. En rad är en sjungen fras; ett betoningstecken hjälper ett ord som modellen ofta uttalar fel.',
	'compose.length': 'Längd, högst',
	'compose.lengthHint':
		'Modellen avslutar låten där den tar slut; det här sätter bara ett tak. Varje extra sekund kostar genereringstid.',

	'style.placeholder': 'Språk, genre, röst, instrument, stämning, tonart, tempo – på engelska',
	'style.together': 'Förekommer ofta med dina taggar',
	'style.startWithLanguage': 'Börja stilen med språket',
	'style.suggestions': 'Taggar från träningsdatan',
	'style.sung': '{count} av dem med sång',
	'style.yourTags': 'Dina taggar i träningsdatan',
	'style.known': {
		one: '{category} · {count} låt i träningsdatan, {sung} med sång',
		other: '{category} · {count} låtar i träningsdatan, {sung} med sång'
	},
	'style.unknown':
		'Din egen tagg: den finns inte i träningsdatan, så modellen får gissa vad den betyder',

	'category.language': 'Språk',
	'category.instrumental': 'Instrumental',
	'category.genre': 'Genre',
	'category.voice': 'Röst',
	'category.instrument': 'Instrument',
	'category.mood': 'Stämning',
	'category.emotion': 'Känsla',
	'category.key': 'Tonart',
	'category.tempo': 'Tempo',
	'category.sound': 'Ljud',
	'category.theme': 'Tema',
	'category.form': 'Form',
	'category.trigger': 'Trigger',
	'category.other': 'Övrigt',

	'score.region': 'Noter',
	'score.title': 'Noter och ackord',
	'score.mode': 'Notläge',
	'score.full': 'Komplett',
	'score.fullNote': 'melodi och ackord',
	'score.melody': 'Melodi',
	'score.melodyNote': 'fritt komp',
	'score.off': 'Av',
	'score.offNote': 'inga noter',
	'score.introOff':
		'Inga noter: musiktokens följer stilen och texten direkt. Välj <em>Komplett</em> för att planera melodi och ackord först.',
	'score.introFull':
		'Modellen skriver först låtens noter i ABC-format: tonart, taktart, tempo, sektioner, en sångstämma och ackord; musiken följer sedan noterna. Skriv dem nu för att ändra ackord och toner innan låten skapas, klistra in egna, eller lämna fältet tomt så skriver modellen dem under genereringen.',
	'score.introMelody':
		'Modellen skriver först låtens noter i ABC-format: tonart, taktart, tempo, sektioner och en sångstämma; musiken följer sedan noterna. Skriv dem nu för att ändra ackord och toner innan låten skapas, klistra in egna, eller lämna fältet tomt så skriver modellen dem under genereringen.',
	'score.write': 'Skriv noterna',
	'score.writeNew': 'Skriv nya noter',
	'score.stop': 'Stoppa',
	'score.transpose': 'Transponera',
	'score.down': 'Transponera ned ett halvtonssteg',
	'score.up': 'Transponera upp ett halvtonssteg',
	'score.undo': 'Ångra ändringar',
	'score.clear': 'Rensa',
	'score.key': 'Tonart',
	'score.meter': 'Taktart',
	'score.tempo': 'Tempo',
	'score.edited': 'ändrade',
	'score.chords': 'Ackord',
	'score.chordsHint': '· klicka för att ändra överallt',
	'score.replaceChord': 'Ersätt ackordet {chord}',
	'score.uses': { one: 'används {count} gång', other: 'används {count} gånger' },
	'score.sheet': 'Notbild',
	'score.abcText': 'ABC-text',
	'score.writing': 'skriver…',
	'score.none': 'Inga noter än.',
	'score.renderFailed': 'Notbilden kunde inte visas: {error}',

	'pro.region': 'Avancerade inställningar',
	'pro.title': 'Generering',
	'pro.applyPreset': 'Använd en förinställning',
	'pro.presetPlaceholder': 'Förinställningar…',
	'pro.guidance': 'Styrning',
	'pro.cfgMusic': 'Musik (stil)',
	'pro.cfgMusicNote': '· 1 = av · −1 = enligt protokollet',
	'pro.cfgLyrics': 'Låttext',
	'pro.same': 'samma',
	'pro.streams': {
		one: '{count} ström per musiktoken.',
		other: '{count} strömmar per musiktoken.'
	},
	'pro.guidanceHint':
		'Dubbel styrning drar mot stilen och mot orden med var sin styrka: <code>{formula}</code>. Starkare styrning mot texten ger stadigare uttal.',
	'pro.sampling': 'Sampling',
	'pro.samplingScore': 'Noter',
	'pro.samplingMusic': 'Musiktokens',
	'pro.samplingCell': '{field} ({stage})',
	'pro.temperature': 'Temperatur',
	'pro.topP': 'Top-p',
	'pro.topK': 'Top-k',
	'pro.repetition': 'Upprepning',
	'pro.window': 'Fönster',
	'pro.minTokens': 'Min. tokens',
	'pro.maxTokens': 'Max. tokens',
	'pro.samplingHint':
		'Upprepningsstraffet delar en logit med straff<sup>antal</sup> för varje gång dess id förekommer i fönstret. Det blir 25 musiktokens per sekund musik; längdreglaget begränsar dem också.',
	'pro.sound': 'Ljud',
	'pro.steps': 'Avbrusningssteg',
	'pro.solver': 'Lösare',
	'pro.evalsHint': {
		one: '{count} körning genom ljudmodellen · {note}.',
		other: '{count} körningar genom ljudmodellen · {note}.'
	},
	'pro.seeds': 'Seeds',
	'pro.keepSeeds': 'Behåll dessa seeds (annars dras nya vid varje körning)',
	'pro.musicSeed': 'Seed för musiken',
	'pro.musicSeedNote': '· noter och tokens',
	'pro.soundSeed': 'Seed för ljudet',
	'pro.soundSeedNote': '· tagningen',
	'pro.newSeed': 'Ny seed',
	'pro.newMusicSeed': 'Ny seed för musiken',
	'pro.newSoundSeed': 'Ny seed för ljudet',
	'pro.seedsHint':
		'−1 betyder en ny slumpad seed. Gillar du en tagning, behåll dess musikseed och ändra bara ljudets seed för att få fler versioner av den.',
	'pro.scoreGuard': 'Notkontroll',
	'pro.replan': 'Skriv om trasiga noter (utan tonart eller taktart) innan någon musik skapas',
	'pro.retries': 'försök',
	'pro.fastMode': 'Snabbläge',
	'pro.fastKernels': 'Snabbare GPU-beräkningar (motorn WebGPU · GGUF)',
	'pro.fastHint':
		'Snabbläget avrundar en del flyttalsberäkningar annorlunda, inom yue2.cpp:s egna testtoleranser. Samma seeds ger då en annan tagning än yue2.cpp eller Ruach Studio skulle ge. Stäng av det för en exakt matchning.',
	'pro.reset': 'Återställ',
	'pro.resetButton': 'Återställ alla inställningar',
	'pro.resetHint':
		'Återställer alla inställningar till standard, även språket och modellvalet. Dina tagningar och nedladdade modeller finns kvar.',
	'pro.resetConfirm':
		'Återställa alla inställningar till standard? Dina tagningar och nedladdade modeller finns kvar.',

	'rig.region': 'Modell',
	'rig.storage': 'Lagring…',
	'rig.model': 'Modell',
	'rig.better': 'Bättre',
	'rig.betterNote': 'Högre kvalitet, tar längre tid',
	'rig.faster': 'Snabbare',
	'rig.fasterNote': 'Snabba utkast, mindre nedladdning',
	'rig.fasterNoteRemote': 'Snabba utkast',
	'rig.nonCommercial': 'Endast för icke-kommersiellt bruk',
	'rig.layers': { one: '{count} lager', other: '{count} lager' },
	'rig.engine': 'Motor',
	'rig.gpu': 'GPU: {adapter}',
	'rig.notYet': '{description} (inte tillgänglig än)',
	'rig.soon': 'snart',
	'rig.weights': 'Vikter',
	'rig.decoder': 'Avkodare',
	'rig.download': 'hämtas första gången och sparas sedan i webbläsaren',
	'rig.downloadOnce': 'hämtas första gången och sparas sedan i den här webbläsaren',
	'rig.runOn': 'Kör på',
	'rig.thisDevice': 'Den här enheten',
	'rig.remote': 'Fjärrserver',
	'rig.remoteNote':
		'Låten skapas på en fjärrserver, utan att använda din egen enhets resurser. Tjänsten erbjuds i mån av möjlighet.',
	'rig.remoteQueue': 'Fjärrserverns kö: {count} väntar',
	'rig.remoteQueueRunning': 'Fjärrserverns kö: {count} väntar, en låt skapas',
	'rig.remoteDown': 'Servern går inte att nå just nu.',
	'rig.remoteNoModel': 'Servern kör inte den här modellen: välj den andra.',

	'run.region': 'Förlopp',
	'run.stopped': 'Stoppad',
	'run.cancel': 'Avbryt',
	'run.writingScore': 'Skriver noterna…',
	'run.makingSong': 'Skapar låten…',
	'run.failed': 'Något gick fel',
	'run.tryAgain': 'Försök igen',
	'run.done': 'Klart',
	'run.scoreReady': 'Noterna är klara att redigera.',
	'run.takeBelow': 'Din tagning finns nedan.',
	'run.elapsed': 'Förfluten tid',
	'run.allStages': { one: '{count} steg', other: 'Alla {count} steg' },
	'run.scorePreview': 'Modellens noter',
	'run.showLog': 'Visa logg ({count})',
	'run.hideLog': 'Dölj logg ({count})',
	'run.tokens': { one: '{count} token', other: '{count} tokens' },
	'run.musicSeconds': '{seconds} s musik',
	'run.upTo': 'upp till {total}',
	'run.each': '{seconds} s styck',
	'run.left': '~{time} kvar',
	'run.remote': 'På fjärrservern',
	'run.remoteConnecting': 'Ansluter till servern…',
	'run.remoteAhead': { one: '{count} låt före din', other: '{count} låtar före din' },
	'run.remoteNext': 'Din är näst på tur',
	'run.remoteStarting': 'Startar på servern…',
	'run.kernels': 'GPU-beräkningar',
	'run.kernelsMusic': 'musiktornet',
	'run.kernelsSound': 'ljudtornet',
	'run.kernelsDecoder': 'avkodaren',
	'run.kernelFast': 'snabba',
	'run.kernelExact': 'exakta',
	'run.kernelsOff': 'exakta: snabbläget är av',
	'run.kernelsUntimed': 'exakta: den här typen av GPU har inte tidsmätts än',
	'run.kernelsUnfit': 'exakta: de snabba fungerar inte på den här GPU:n',

	'stage.engine': 'Startar motorn',
	'stage.tokenizer': 'Laddar tokeniseraren',
	'stage.load-ar': 'Laddar musiktornet',
	'stage.score': 'Skriver noterna',
	'stage.music': 'Skriver musiktokens',
	'stage.load-nar': 'Laddar ljudtornet',
	'stage.sound': 'Målar ljudet',
	'stage.load-vae': 'Laddar avkodaren',
	'stage.decode': 'Avkodar ljudet',

	'simpleStage.engine': 'Förbereder',
	'simpleStage.tokenizer': 'Läser texten',
	'simpleStage.load-ar': 'Laddar musikmodellen',
	'simpleStage.score': 'Skriver noterna',
	'simpleStage.music': 'Skriver musiken',
	'simpleStage.load-nar': 'Laddar ljudmodellen',
	'simpleStage.sound': 'Skapar ljudet',
	'simpleStage.load-vae': 'Laddar modellen för ljudfilen',
	'simpleStage.decode': 'Gör klart ljudfilen',

	'pipeline.scoreAgain': 'Skriver noterna igen (försök {n})',
	'pipeline.downloading': 'Laddar ned {file}',
	'pipeline.uploadMusic': 'Laddar upp musiktornet till GPU:n ({file})',
	'pipeline.uploadSound': 'Laddar upp ljudtornet till GPU:n ({file})',
	'pipeline.uploadDecoder': 'Laddar upp avkodaren till GPU:n ({file})',
	'pipeline.graphMusic': 'Musiktornet: {graph}',
	'pipeline.graphSound': 'Ljudtornet: {graph}',
	'pipeline.graphDecoder': 'Avkodaren: {graph}',
	'pipeline.graphUploadMusic': 'Musiktornet: laddar upp {graph} till GPU:n',
	'pipeline.graphUploadSound': 'Ljudtornet: laddar upp {graph} till GPU:n',
	'pipeline.graphUploadDecoder': 'Avkodaren: laddar upp {graph} till GPU:n',

	'error.engineGone':
		'Den här tagningen gjordes med en motor som den här versionen inte längre har.',
	'error.restarted': 'Motorn startades om.',
	'error.unknown': 'Okänt fel.',
	'error.unknownEngine': 'Okänd motor ”{id}”.',
	'error.deviceLost': 'Kontakten med GPU:n förlorades; motorn startas om vid nästa körning.',
	'error.remoteUnreachable':
		'Fjärrservern går inte att nå. Kontrollera anslutningen eller försök igen senare.',
	'error.remoteBusy':
		'Du har redan en låt på servern. Den skapar en i taget per besökare: vänta tills den är klar.',
	'error.remoteFull': 'Serverns kö är full. Försök igen om några minuter.',
	'error.remoteLost': 'Servern tappade bort låten (den kan ha startats om). Försök igen.',
	'error.remoteNoModel': 'Fjärrservern kör inte den här modellen.',

	'take.untitled': 'Namnlös',
	'take.noStyle': 'Ingen stilrad',
	'take.seeds': 'Seed för musik · seed för ljud',
	'take.truncatedNote': 'Ett steg nådde sin tokenbudget',
	'take.truncatedNoteSimple': 'Modellen nådde en längdgräns innan låten tog slut',
	'take.truncated': 'kapad vid gränsen',
	'take.newTakeOf': 'ny tagning av ”{title}”',
	'take.downloadWav': 'Ladda ned WAV',
	'take.downloadMp3': 'Ladda ned MP3',
	'take.saveMp3': 'Spara MP3',
	'take.mp3Queued': 'MP3 i kö',
	'take.mp3Encoding': 'Skapar MP3',
	'take.mp3Progress': 'Skapar MP3 {percent}',
	'take.mp3Ready': 'MP3-filen är klar att spara',
	'take.mp3Saved': 'MP3-filen är sparad',
	'take.mp3Failed': 'MP3-exporten misslyckades.',
	'take.mp3FailedDetail': 'MP3-exporten misslyckades: <detail/>',
	'take.share': 'Dela',
	'take.shareNote':
		'Kopiera en länk med låtens seeds och inställningar, så att den kan skapas igen',
	'take.shareNoteSimple': 'Kopiera en länk som skapar den här låten igen',
	'take.linkCopied': 'Länken är kopierad',
	'take.shareManual': 'Kopiera den här länken för att dela låten:',
	'take.newTake': 'Ny tagning',
	'take.newTakeNote': 'Samma musik, ny seed för ljudet',
	'take.newTakeNoteSimple': 'Behåller musiken och byter ljudet',
	'take.waitForRun': 'Den pågående körningen måste bli klar först',
	'take.remote': 'Fjärrserver',
	'take.reuse': 'Redigera och återanvänd',
	'take.replayJson': 'Replay-JSON',
	'take.delete': 'Ta bort',
	'take.details': 'Detaljer',
	'take.made': 'Skapad',
	'take.madeIn': 'Genereringstid',
	'take.madeInValue': '{time} ({factor} × låtens längd)',
	'take.score': 'Noter',
	'take.scoreValue': {
		one: '{count} token i {rate} tok/s',
		other: '{count} tokens i {rate} tok/s'
	},
	'take.music': 'Musiktokens',
	'take.musicValue': '{tokens}, {ms} ms/steg med {streams}',
	'take.tokens': { one: '{count} token', other: '{count} tokens' },
	'take.streams': { one: '{count} ström', other: '{count} strömmar' },
	'take.prefill': 'Prefill',
	'take.rate': '{rate} tok/s',
	'take.sound': 'Ljud',
	'take.soundValue': '{evaluations}, {each} styck ({solver}, {steps})',
	'take.evaluations': { one: '{count} anrop', other: '{count} anrop' },
	'take.steps': { one: '{count} steg', other: '{count} steg' },
	'take.decoder': 'Avkodare',
	'take.decoderValue': '{seconds} s per minut ljud',
	'take.kernels': 'Beräkning',
	'take.kernelsFast': 'snabb (avrundar annorlunda än yue2.cpp)',
	'take.kernelsExact': 'exakt (som yue2.cpp med samma seeds)',
	'take.guidance': 'Styrning',
	'take.guidanceLyrics': '{cfg} / text {lyrics}',

	'player.play': 'Spela ”{title}”',
	'player.pause': 'Pausa ”{title}”',
	'player.position': 'Position i ”{title}”',
	'player.time': '{time} av {total}',

	'compare.title': 'Jämför körningar',
	'compare.note':
		'Hastigheten för varje tagning på den här enheten, så att de två motorerna och kvantiseringarna går att jämföra. Körningar med samma inställningar jämförs bäst.',
	'compare.take': 'Tagning',
	'compare.engine': 'Motor',
	'compare.model': 'Modell',
	'compare.length': 'Längd',
	'compare.score': 'Noter tok/s',
	'compare.scoreNote': 'Tokens per sekund för noterna',
	'compare.music': 'Musik ms/steg',
	'compare.musicNote': 'Millisekunder per steg för musiktokens (alla styrningsströmmar)',
	'compare.prefill': 'Prefill tok/s',
	'compare.prefillNote': 'Prefill-tokens per sekund',
	'compare.sound': 'Ljud /anrop',
	'compare.soundNote': 'Sekunder per anrop till ljudtornet',
	'compare.vae': 'VAE s/min',
	'compare.vaeNote': 'Avkodarens sekunder per minut ljud',
	'compare.total': 'Totalt',

	'storage.title': 'Lagring',
	'storage.close': 'Stäng',
	'storage.lead':
		'Modellfilerna laddas ned en gång och sparas i webbläsarens privata lagring för den här webbplatsen.',
	'storage.usage': 'Använder {usage} av {quota} tillgängligt.',
	'storage.evict': 'Webbläsaren kan rensa bort dem om lagringsutrymmet tar slut.',
	'storage.old': 'gammal version',
	'storage.partial': 'ofullständig',
	'storage.delete': 'Ta bort',
	'storage.total': { one: '<size/> i {count} fil', other: '<size/> i {count} filer' },
	'storage.deleteAll': 'Ta bort alla',
	'storage.confirmDeleteAll':
		'Ta bort alla nedladdade modellfiler? De laddas ned igen när de behövs.',
	'storage.empty': 'Inget nedladdat än.',
	'storage.mirror': 'Avancerat: lokal modellspegel',
	'storage.mirrorHint':
		'Läs modellfilerna från en lokal server med strukturen <code>{layout}</code> (med stöd för CORS och Range) i stället för från Hugging Face. Filer som läses så här cachas inte.',
	'storage.use': 'Använd',
	'storage.reset': 'Återställ',
	'storage.using': 'Använder <code>{url}</code>',

	'unit.B': 'B',
	'unit.KB': 'kB',
	'unit.MB': 'MB',
	'unit.GB': 'GB',
	'unit.TB': 'TB',
	'unit.ms': '{value} ms',
	'unit.s': '{value} s',
	'unit.perSecond': '{value}/s'
};

export const svExternal: ExternalCatalog = {
	// models
	'Ruach Studio’s depth-upscaled YuE2 (38 layers), trained further on 6,648 h of music.':
		'Ruach Studios djupuppskalade YuE2 (38 lager), vidaretränad på 6 648 timmar musik.',
	'The original lyrics-to-song model by m-a-p (28 layers).':
		'Den ursprungliga text-till-låt-modellen från m-a-p (28 lager).',

	// presets and solvers
	'Ruach Studio · Music up to 8:00': 'Ruach Studio · Musik upp till 8:00',
	'Fast draft': 'Snabbt utkast',
	'm-a-p reference': 'm-a-p-referens',
	'Multistep (AB2)': 'Flerstegsmetod (AB2)',
	Midpoint: 'Mittpunkt',
	Heun: 'Heun',
	Euler: 'Euler',
	'Ruach Studio default': 'Ruach Studios standard',
	'second order': 'andra ordningen',
	'first order': 'första ordningen',

	// engines
	'Hand-written WebGPU kernels running the official GGUF quantizations, streamed straight from Hugging Face.':
		'Handskriven WebGPU-kod som kör de officiella GGUF-kvantiseringarna, strömmade direkt från Hugging Face.',
	'onnxruntime-web on the WebGPU execution provider, running ONNX exports of the models.':
		'onnxruntime-web med WebGPU som exekveringsleverantör, som kör ONNX-exporter av modellerna.',
	'A stand-in engine for testing the interface: no GPU, no download, sine tones.':
		'En testmotor för gränssnittet: ingen GPU, ingen nedladdning, sinustoner.',
	'official quant, up to 2.2 GB of weights on the GPU per tower; validated against yue2.cpp':
		'officiell kvantisering, upp till 2,2 GB vikter på GPU:n per torn; validerad mot yue2.cpp',
	'recommended by the authors, up to 3.0 GB per tower; Q8_0 path validated on synthetic tensors only':
		'rekommenderas av skaparna, upp till 3,0 GB per torn; Q8_0-vägen är bara validerad på syntetiska tensorer',
	'Serveurperso GGUF, up to 1.8 GB of weights on the GPU per tower; validated against yue2.cpp':
		'GGUF från Serveurperso, upp till 1,8 GB vikter på GPU:n per torn; validerad mot yue2.cpp',
	'Serveurperso GGUF, up to 2.4 GB per tower; Q8_0 path validated on synthetic tensors only':
		'GGUF från Serveurperso, upp till 2,4 GB per torn; Q8_0-vägen är bara validerad på syntetiska tensorer',
	'float32, ~0.25 GB of weights + ~0.55 GB of tile buffers':
		'float32, ~0,25 GB vikter + ~0,55 GB tile-buffertar',
	'float32, ~0.77 GB of weights + ~0.62 GB of tile buffers':
		'float32, ~0,77 GB vikter + ~0,62 GB tile-buffertar',
	'Ruach Studio’s pick of the x3 decoders; float32, ~0.77 GB of weights + ~0.62 GB of tile buffers':
		'Ruach Studios val bland x3-avkodarna; float32, ~0,77 GB vikter + ~0,62 GB tile-buffertar',
	'8-bit weights in blocks of 32 (as GGUF Q8_0); recommended':
		'8-bitarsvikter i block om 32 (som GGUF Q8_0); rekommenderas',
	'4-bit weights: smaller and lower quality, not recommended for the 4.6B':
		'4-bitarsvikter: mindre och sämre kvalitet, rekommenderas inte för 4.6B',

	// the WebGPU check
	'This browser has no WebGPU. Use a recent Chrome or Edge, Safari 26+, or Firefox 141+ on Windows.':
		'Den här webbläsaren saknar WebGPU. Använd en ny version av Chrome eller Edge, Safari 26+ eller Firefox 141+ på Windows.',
	'WebGPU is present but no GPU adapter is available.':
		'WebGPU finns, men ingen GPU-adapter är tillgänglig.',

	// request validation
	'The style, lyrics and score must be text.': 'Stil, låttext och noter måste vara text.',
	'Write a style line, lyrics, or both.': 'Skriv en stilrad, en låttext eller båda.',
	'Unknown score mode.': 'Okänt notläge.',
	'Unknown solver.': 'Okänd lösare.',
	'The length must be at least one second.': 'Längden måste vara minst en sekund.',
	'Steps must be an integer from 1 to 200.': 'Antalet steg måste vara ett heltal från 1 till 200.',
	'Guidance must be in (0, 10], or −1 for the protocol default.':
		'Styrningen måste ligga i (0, 10], eller vara −1 för protokollets standard.',
	'Lyrics guidance must be in [0, 10].': 'Styrningen mot texten måste ligga i [0, 10].',
	'Seeds must be whole numbers (−1 draws a new one).': 'Seeds måste vara heltal (−1 drar en ny).',
	'Fast mode must be on or off.': 'Snabbläget måste vara på eller av.',
	'Score retries must be a whole number from 0 to 8.':
		'Antalet försök för noterna måste vara ett heltal från 0 till 8.',
	'The music tokens to replay are not valid codec values (0–32767).':
		'Musiktokens att spela upp igen är inte giltiga kodekvärden (0–32767).',
	'Score sampling is outside the protocol bounds':
		'Samplingen för noterna ligger utanför protokollets gränser',
	'Music token sampling is outside the protocol bounds':
		'Samplingen för musiktokens ligger utanför protokollets gränser',

	// the engine worker and its client
	'The engine worker crashed.': 'Motorns bakgrundsprocess kraschade.',
	'The engine worker sent a broken message.':
		'Motorns bakgrundsprocess skickade ett trasigt meddelande.',
	'The engine worker has stopped.': 'Motorns bakgrundsprocess har stoppats.',
	'The engine was stopped.': 'Motorn stoppades.',
	'Unknown error.': 'Okänt fel.',

	// the pipeline's stage lines
	'Starting the engine': 'Startar motorn',
	'Loading the tokenizer': 'Laddar tokeniseraren',
	'Loading the music tower': 'Laddar musiktornet',
	'Loading the sound tower': 'Laddar ljudtornet',
	'Loading the decoder': 'Laddar avkodaren',
	'Writing the score': 'Skriver noterna',
	'Writing the musical tokens': 'Skriver musiktokens',
	'Reading the musical tokens': 'Läser musiktokens',
	'Painting the sound': 'Målar ljudet',
	'Decoding the audio': 'Avkodar ljudet'
};
