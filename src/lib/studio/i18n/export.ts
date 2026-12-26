// Export: what leaves the studio, and what to know about it. Swedish says del (section), tagning,
// stem and mix; Ukrainian частина, дубль, стем and мікс.

import { defineTexts } from './index';

export const exportTexts = defineTexts({
	en: {
		title: 'Export',

		kind: 'What to export',
		'kind.mix': 'The song',
		'kind.mix.what': 'One file to play, send or publish',
		'kind.stems': 'Stems',
		'kind.stems.what': 'A file for each, for another music program',
		'kind.midi': 'Chords and notes',
		'kind.midi.what': 'As MIDI, for another music program',
		'kind.lyrics': 'Lyrics',
		'kind.lyrics.what': 'As text, with the chords if you like',
		'kind.project': 'The whole project',
		'kind.project.what': 'To keep, or to go on in another place',

		part: 'How much of it',
		'part.song': 'All',
		'part.sections': 'Sections',
		'part.loop': 'Loop',
		'part.noLoop': 'The loop is off. Turn it on beside the play key.',
		'part.chosen': 'Choose them in the strip at the top. Shift takes several in a row.',
		more: { one: '{count} more', other: '{count} more' },

		format: 'File',
		'format.wav24': 'WAV 24-bit',
		'format.wav16': 'WAV 16-bit',
		'format.mp3': 'MP3',
		'format.wav24.what': 'Nothing is lost. For publishing, or for another music program.',
		'format.wav16.what': 'As on a CD. For what can’t read 24-bit.',
		'format.mp3.what': 'Small enough to send. A touch quieter than the WAV.',
		'stems.what':
			'The mix comes with them as a file of its own. Played together, the stems add up to it.',
		lyrics: 'What is in it',
		'lyrics.words': 'Words',
		'lyrics.sections': '+ Sections',
		'lyrics.chords': '+ Chords',

		make: 'Make the file',
		save: 'Save the file',
		'making.mix': 'Mixing the song',
		'making.stems': 'Making the stems',
		'making.midi': 'Writing the notes',
		'making.lyrics': 'Writing the lyrics',
		'making.project': 'Packing the project',
		first: 'You can listen to it before you save it.',
		ready: 'It’s ready. Listen to it, then save it.',
		saved: 'Your browser puts it with your downloads.',
		failed: 'The file couldn’t be made.',
		'failed.lost': 'Try again: it is made with silence in its place.',
		about: 'about {size}',

		// what the files are called
		'file.mix': 'Mix',
		'file.stems': 'stems',
		'file.lyrics': 'lyrics',

		// the map of what goes in, and the finished sound
		chords: 'Chords',
		tune: 'Tune',
		leftOut: 'left out',
		'hint.mix': 'The mix appears here once it is made',
		'hint.stems': 'Comes with the stems',
		noPicture: 'This browser can’t show it. You can save it all the same.',
		notPlayed: 'This browser can’t play it. You can save it all the same.',
		play: 'Play {name}',
		pause: 'Pause {name}',
		place: 'Place in {name}',
		placeOf: '{at} of {all}',
		time: 'Time',
		peak: 'Peak',
		'loudness.louder': 'Louder than most songs on streaming services, which turn it down.',
		'loudness.alike': 'About as loud as most songs on streaming services.',
		'loudness.quieter': 'A little quieter than most songs on streaming services.',
		'loudness.muchQuieter': 'Much quieter than most songs on streaming services.',
		'loudness.toLevels': 'Make it louder in Levels',
		'loudness.figure': 'Loudness {lufs} LUFS (streaming services: about −14)',
		heldBack:
			'The loudest places are held back by up to {db} dB, so that nothing distorts. If it sounds squeezed, turn the whole song down in Levels.',
		lowered:
			'All files are {db} dB quieter than in the studio, because one stem by itself was too loud for a file. Together they still add up to the mix.',

		// what to look at first
		checks: 'Look at this first',
		checksMore: { one: 'Show {count} more', other: 'Show {count} more' },
		'check.lost': '{stems}: a sound is no longer in this browser. There is silence in its place.',
		'check.solo': 'Solo is on, so nothing else is in the file: {stems}.',
		'check.muted': 'Muted or turned all the way down, so not in the file: {stems}.',
		'check.making': 'Something here is still being made. It isn’t in the file yet.',
		'check.silent': '{sections}: nothing is made here yet. It will be silent.',
		'check.silentGuide':
			'{sections}: nothing is made here yet. It will be silent, as the chords you hear are only a guide.',
		'check.stale': '{sections}: out of date. Changed since it was made: {what}.',
		'check.open': '{sections}: the music stops before the section ends.',
		'check.chordless': '{sections}: no chords are written, so the file rests here.',
		'to.song': 'Song',
		'to.stems': 'Stems',
		'to.levels': 'Levels',

		// nothing to export
		'nothing.sound': 'No sound to export yet',
		'nothing.sound.what':
			'Make the band in Stems, or record something. The chords you hear until then are only a guide.',
		'nothing.soundHere': 'Nothing plays in this part',
		'nothing.soundHere.what': 'Choose another part of the song, or make this one in Stems.',
		'nothing.muted': 'Everything here is silent',
		'nothing.muted.what': 'All stems in this part are muted or turned all the way down.',
		'nothing.long': 'Longer than an hour',
		'nothing.long.what': 'That is too much for one file. Choose a part of the song.',
		'nothing.midi': 'No chords and no notes here',
		'nothing.midi.what': 'Write some chords in Song, and they go into the file.',
		'nothing.lyrics': 'No words here',
		'nothing.lyrics.what': 'Write some lyrics in Song, and they go into the file.',
		'goto.song': 'Go to Song',
		'goto.stems': 'Go to Stems',
		'goto.levels': 'Go to Levels',

		// whose sound it is
		publish: 'Before you publish it',
		'publish.ai': 'Made by AI: {stems}.',
		'publish.own': 'Recorded or brought in by you: {stems}.',
		'publish.say': 'Many places where music is published ask you to say so.',
		'publish.nonCommercial':
			'The licence of the model that made the music allows non-commercial use only.',
		'publish.split':
			'The model that split it into stems has no clear licence: ask its authors before you publish or sell.',
		'publish.licences': 'All licences in Settings',

		// the project's file
		'contents.sections': { one: 'section', other: 'sections' },
		'contents.stems': { one: 'stem', other: 'stems' },
		'contents.takes': { one: 'take', other: 'takes' },
		'contents.songs': {
			one: 'song or part the model made',
			other: 'songs and parts the model made'
		},
		'contents.what':
			'Everything is in it, the takes you don’t use as well. Open it in the studio on another computer to go on where you left off.',
		'contents.where':
			'Your songs are kept in this browser only. If its data is cleared, this file is what you have left.',

		// when it is ready and another tab is shown
		'news.mix': 'Your song is ready to save',
		'news.stems': 'Your stems are ready to save',
		'news.failed': 'The file couldn’t be made',
		'news.open': 'Open Export'
	},
	sv: {
		title: 'Export',

		kind: 'Vad som ska exporteras',
		'kind.mix': 'Låten',
		'kind.mix.what': 'En fil att spela, skicka eller ge ut',
		'kind.stems': 'Stems',
		'kind.stems.what': 'En fil för varje, till ett annat musikprogram',
		'kind.midi': 'Ackord och toner',
		'kind.midi.what': 'Som MIDI, till ett annat musikprogram',
		'kind.lyrics': 'Låttext',
		'kind.lyrics.what': 'Som text, med ackorden om du vill',
		'kind.project': 'Hela projektet',
		'kind.project.what': 'Att spara, eller fortsätta med någon annanstans',

		part: 'Hur mycket av den',
		'part.song': 'Allt',
		'part.sections': 'Delar',
		'part.loop': 'Loop',
		'part.noLoop': 'Loopen är av. Slå på den bredvid spelknappen.',
		'part.chosen': 'Välj dem i remsan högst upp. Med Skift tar du flera i rad.',
		more: { one: '{count} till', other: '{count} till' },

		format: 'Fil',
		'format.wav24': 'WAV 24-bit',
		'format.wav16': 'WAV 16-bit',
		'format.mp3': 'MP3',
		'format.wav24.what': 'Inget går förlorat. För utgivning, eller för ett annat musikprogram.',
		'format.wav16.what': 'Som på en cd. För det som inte kan läsa 24-bit.',
		'format.mp3.what': 'Liten nog att skicka. Aningen svagare än WAV-filen.',
		'stems.what':
			'Mixen följer med som en egen fil. Spelade tillsammans låter stemsen precis som den.',
		lyrics: 'Vad som är med',
		'lyrics.words': 'Ord',
		'lyrics.sections': '+ Delar',
		'lyrics.chords': '+ Ackord',

		make: 'Gör filen',
		save: 'Spara filen',
		'making.mix': 'Mixar låten',
		'making.stems': 'Gör stemsen',
		'making.midi': 'Skriver tonerna',
		'making.lyrics': 'Skriver låttexten',
		'making.project': 'Packar projektet',
		first: 'Du kan lyssna på den innan du sparar den.',
		ready: 'Den är klar. Lyssna på den och spara den sedan.',
		saved: 'Webbläsaren lägger den bland dina hämtade filer.',
		failed: 'Filen kunde inte göras.',
		'failed.lost': 'Försök igen: då görs den med tystnad på den platsen.',
		about: 'cirka {size}',

		'file.mix': 'Mix',
		'file.stems': 'stems',
		'file.lyrics': 'text',

		chords: 'Ackord',
		tune: 'Melodi',
		leftOut: 'inte med',
		'hint.mix': 'Här visas mixen när den är gjord',
		'hint.stems': 'Följer med stemsen',
		noPicture: 'Webbläsaren kan inte visa den. Du kan spara den ändå.',
		notPlayed: 'Webbläsaren kan inte spela den. Du kan spara den ändå.',
		play: 'Spela {name}',
		pause: 'Pausa {name}',
		place: 'Plats i {name}',
		placeOf: '{at} av {all}',
		time: 'Tid',
		peak: 'Topp',
		'loudness.louder': 'Starkare än de flesta låtar på strömningstjänster, som då sänker den.',
		'loudness.alike': 'Ungefär lika stark som de flesta låtar på strömningstjänster.',
		'loudness.quieter': 'Lite svagare än de flesta låtar på strömningstjänster.',
		'loudness.muchQuieter': 'Mycket svagare än de flesta låtar på strömningstjänster.',
		'loudness.toLevels': 'Gör den starkare i Nivåer',
		'loudness.figure': 'Ljudstyrka {lufs} LUFS (strömningstjänster: omkring −14)',
		heldBack:
			'De starkaste ställena hålls tillbaka med upp till {db} dB så att inget förvrängs. Låter det hopklämt, sänk hela låten i Nivåer.',
		lowered:
			'Alla filer är {db} dB svagare än i studion, eftersom en stem för sig var för stark för en fil. Tillsammans blir de fortfarande mixen.',

		checks: 'Titta på det här först',
		checksMore: { one: 'Visa {count} till', other: 'Visa {count} till' },
		'check.lost':
			'{stems}: ett ljud finns inte längre i den här webbläsaren. Det är tyst på den platsen.',
		'check.solo': 'Solo är på, så inget annat är med i filen: {stems}.',
		'check.muted': 'Tystat eller helt neddraget, alltså inte med i filen: {stems}.',
		'check.making': 'Något här håller fortfarande på att göras. Det är inte med i filen än.',
		'check.silent': '{sections}: här är inget gjort än. Det blir tyst.',
		'check.silentGuide':
			'{sections}: här är inget gjort än. Det blir tyst, för ackorden du hör är bara till hjälp.',
		'check.stale': '{sections}: inaktuellt. Ändrat sedan det gjordes: {what}.',
		'check.open': '{sections}: musiken slutar före delens slut.',
		'check.chordless': '{sections}: inga ackord är skrivna, så filen har paus här.',
		'to.song': 'Låt',
		'to.stems': 'Stems',
		'to.levels': 'Nivåer',

		'nothing.sound': 'Det finns inget ljud att exportera än',
		'nothing.sound.what':
			'Gör bandet i Stems, eller spela in något. Ackorden du hör fram till dess är bara till hjälp.',
		'nothing.soundHere': 'Inget spelas i den här delen',
		'nothing.soundHere.what': 'Välj en annan del av låten, eller gör den här i Stems.',
		'nothing.muted': 'Allt här är tyst',
		'nothing.muted.what': 'Alla stems här är tystade eller helt neddragna.',
		'nothing.long': 'Längre än en timme',
		'nothing.long.what': 'Det är för mycket för en fil. Välj en del av låten.',
		'nothing.midi': 'Här finns varken ackord eller toner',
		'nothing.midi.what': 'Skriv några ackord i Låt, så kommer de med i filen.',
		'nothing.lyrics': 'Här finns inga ord',
		'nothing.lyrics.what': 'Skriv en text i Låt, så kommer den med i filen.',
		'goto.song': 'Gå till Låt',
		'goto.stems': 'Gå till Stems',
		'goto.levels': 'Gå till Nivåer',

		publish: 'Innan du ger ut den',
		'publish.ai': 'Gjort av AI: {stems}.',
		'publish.own': 'Inspelat eller tillagt av dig: {stems}.',
		'publish.say': 'Många ställen där musik ges ut ber dig att berätta det.',
		'publish.nonCommercial':
			'Licensen för modellen som gjorde musiken tillåter bara icke-kommersiellt bruk.',
		'publish.split':
			'Modellen som delade upp den i stems har ingen tydlig licens: fråga upphovsmännen innan du ger ut eller säljer.',
		'publish.licences': 'Alla licenser i Inställningar',

		'contents.sections': { one: 'del', other: 'delar' },
		'contents.stems': { one: 'stem', other: 'stems' },
		'contents.takes': { one: 'tagning', other: 'tagningar' },
		'contents.songs': {
			one: 'låt eller del som modellen gjort',
			other: 'låtar och delar som modellen gjort'
		},
		'contents.what':
			'Allt är med, även tagningarna du inte använder. Öppna den i studion på en annan dator och fortsätt där du slutade.',
		'contents.where':
			'Dina låtar finns bara i den här webbläsaren. Om dess data rensas är det den här filen du har kvar.',

		'news.mix': 'Din låt är klar att spara',
		'news.stems': 'Dina stems är klara att spara',
		'news.failed': 'Filen kunde inte göras',
		'news.open': 'Öppna Export'
	},
	uk: {
		title: 'Експорт',

		kind: 'Що експортувати',
		'kind.mix': 'Пісня',
		'kind.mix.what': 'Один файл, щоб слухати, надіслати чи видати',
		'kind.stems': 'Стеми',
		'kind.stems.what': 'Кожен окремим файлом, для іншої музичної програми',
		'kind.midi': 'Акорди й ноти',
		'kind.midi.what': 'У форматі MIDI, для іншої музичної програми',
		'kind.lyrics': 'Слова',
		'kind.lyrics.what': 'Текстом, за бажання з акордами',
		'kind.project': 'Увесь проєкт',
		'kind.project.what': 'Щоб зберегти або продовжити деінде',

		part: 'Скільки пісні',
		'part.song': 'Усе',
		'part.sections': 'Частини',
		'part.loop': 'Повтор',
		'part.noLoop': 'Повтор вимкнено. Увімкніть його біля кнопки відтворення.',
		'part.chosen': 'Вибирайте їх у стрічці вгорі. Із Shift можна взяти кілька поспіль.',
		more: { one: 'ще {count}', few: 'ще {count}', many: 'ще {count}', other: 'ще {count}' },

		format: 'Файл',
		'format.wav24': 'WAV 24 біти',
		'format.wav16': 'WAV 16 біт',
		'format.mp3': 'MP3',
		'format.wav24.what': 'Без жодних втрат. Для видання або для іншої музичної програми.',
		'format.wav16.what': 'Як на компакт-диску. Для програм, що не читають 24 біти.',
		'format.mp3.what': 'Досить малий, щоб надіслати. Трохи тихіший за WAV.',
		'stems.what': 'Мікс додається окремим файлом. Разом стеми звучать точно як він.',
		lyrics: 'Що в ньому',
		'lyrics.words': 'Слова',
		'lyrics.sections': '+ Частини',
		'lyrics.chords': '+ Акорди',

		make: 'Створити файл',
		save: 'Зберегти файл',
		'making.mix': 'Зводить пісню',
		'making.stems': 'Готує стеми',
		'making.midi': 'Записує ноти',
		'making.lyrics': 'Записує слова',
		'making.project': 'Пакує проєкт',
		first: 'Його можна послухати, перш ніж зберегти.',
		ready: 'Готово. Послухайте, а тоді збережіть.',
		saved: 'Браузер кладе його до ваших завантажень.',
		failed: 'Не вдалося створити файл.',
		'failed.lost': 'Спробуйте ще раз: на тому місці буде тиша.',
		about: 'близько {size}',

		'file.mix': 'Мікс',
		'file.stems': 'стеми',
		'file.lyrics': 'слова',

		chords: 'Акорди',
		tune: 'Мелодія',
		leftOut: 'не входить',
		'hint.mix': 'Тут зʼявиться мікс, щойно його буде створено',
		'hint.stems': 'Додається до стемів',
		noPicture: 'Цей браузер не може його показати. Зберегти все одно можна.',
		notPlayed: 'Цей браузер не може його відтворити. Зберегти все одно можна.',
		play: 'Грати: {name}',
		pause: 'Пауза: {name}',
		place: 'Місце у файлі: {name}',
		placeOf: '{at} із {all}',
		time: 'Час',
		peak: 'Пік',
		'loudness.louder':
			'Гучніше за більшість пісень на стримінгових сервісах, тож там її зроблять тихішою.',
		'loudness.alike': 'Приблизно така ж гучна, як більшість пісень на стримінгових сервісах.',
		'loudness.quieter': 'Трохи тихіша за більшість пісень на стримінгових сервісах.',
		'loudness.muchQuieter': 'Набагато тихіша за більшість пісень на стримінгових сервісах.',
		'loudness.toLevels': 'Зробити гучнішою в «Рівнях»',
		'loudness.figure': 'Гучність {lufs} LUFS (стримінгові сервіси: приблизно −14)',
		heldBack:
			'Найгучніші місця притишено щонайбільше на {db} дБ, щоб нічого не спотворювалося. Якщо звук здається стиснутим, зробіть усю пісню тихішою в Рівнях.',
		lowered:
			'Усі файли на {db} дБ тихіші, ніж у студії, бо один стем сам був загучний для файлу. Разом вони й далі дають той самий мікс.',

		checks: 'Спершу погляньте на це',
		checksMore: {
			one: 'Показати ще {count}',
			few: 'Показати ще {count}',
			many: 'Показати ще {count}',
			other: 'Показати ще {count}'
		},
		'check.lost': '{stems}: звуку вже немає в цьому браузері. На його місці тиша.',
		'check.solo': 'Увімкнено соло, тож у файлі більше нічого немає: {stems}.',
		'check.muted': 'Заглушено або стишено до кінця, тож у файл не входить: {stems}.',
		'check.making': 'Дещо тут ще створюється. У файл воно поки не входить.',
		'check.silent': '{sections}: тут ще нічого не створено. Буде тиша.',
		'check.silentGuide':
			'{sections}: тут ще нічого не створено. Буде тиша, бо акорди, які ви чуєте, лише допоміжні.',
		'check.stale': '{sections}: застаріло. Відтоді змінилося: {what}.',
		'check.open': '{sections}: музика закінчується раніше за частину.',
		'check.chordless': '{sections}: акордів не записано, тож у файлі тут пауза.',
		'to.song': 'Пісня',
		'to.stems': 'Стеми',
		'to.levels': 'Рівні',

		'nothing.sound': 'Поки немає звуку для експорту',
		'nothing.sound.what':
			'Створіть гурт у Стемах або запишіть щось. Акорди, які ви чуєте доти, лише допоміжні.',
		'nothing.soundHere': 'Тут нічого не грає',
		'nothing.soundHere.what': 'Виберіть інше місце в пісні або створіть це в Стемах.',
		'nothing.muted': 'Тут усе мовчить',
		'nothing.muted.what': 'Усі стеми тут заглушено або стишено до кінця.',
		'nothing.long': 'Довше за годину',
		'nothing.long.what': 'Це забагато для одного файлу. Виберіть частину пісні.',
		'nothing.midi': 'Тут немає ні акордів, ні нот',
		'nothing.midi.what': 'Напишіть акорди в Пісні, і вони потраплять у файл.',
		'nothing.lyrics': 'Тут немає слів',
		'nothing.lyrics.what': 'Напишіть слова в Пісні, і вони потраплять у файл.',
		'goto.song': 'До Пісні',
		'goto.stems': 'До Стемів',
		'goto.levels': 'До Рівнів',

		publish: 'Перш ніж видавати',
		'publish.ai': 'Створив ШІ: {stems}.',
		'publish.own': 'Записали або додали ви: {stems}.',
		'publish.say': 'Багато майданчиків, де видають музику, просять про це повідомити.',
		'publish.nonCommercial':
			'Ліцензія моделі, що створила музику, дозволяє лише некомерційне використання.',
		'publish.split':
			'Модель, що поділила її на стеми, не має чіткої ліцензії: запитайте авторів, перш ніж видавати чи продавати.',
		'publish.licences': 'Усі ліцензії в Налаштуваннях',

		'contents.sections': { one: 'частина', few: 'частини', many: 'частин', other: 'частини' },
		'contents.stems': { one: 'стем', few: 'стеми', many: 'стемів', other: 'стема' },
		'contents.takes': { one: 'дубль', few: 'дублі', many: 'дублів', other: 'дубля' },
		'contents.songs': {
			one: 'пісня чи частина від моделі',
			few: 'пісні та частини від моделі',
			many: 'пісень і частин від моделі',
			other: 'пісні та частини від моделі'
		},
		'contents.what':
			'У ньому все, навіть дублі, яких ви не використовуєте. Відкрийте його в студії на іншому компʼютері й продовжуйте з того самого місця.',
		'contents.where':
			'Ваші пісні зберігаються лише в цьому браузері. Якщо його дані буде стерто, у вас лишиться цей файл.',

		'news.mix': 'Вашу пісню можна зберігати',
		'news.stems': 'Ваші стеми можна зберігати',
		'news.failed': 'Не вдалося створити файл',
		'news.open': 'Відкрити Експорт'
	}
});
