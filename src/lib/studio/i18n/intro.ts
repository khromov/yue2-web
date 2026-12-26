// Texts of the introduction (ui/intro/). A step is a heading of a few words and at most two short sentences;
// a note says what a person should know before they begin. Every word of it has to be true wherever songs
// are made: `private` where nothing leaves this computer, `sent` where a server elsewhere makes them,
// `cannot` where this browser can't. {make} is the name of the key that makes a song (commonTexts).
// Ukrainian headings hold their little words to the next one with no-break spaces.

import { defineTexts } from './index';

export const introTexts = defineTexts({
	en: {
		title: 'Introduction to the studio',
		show: 'Show the introduction',
		skip: 'Skip',
		back: 'Back',
		next: 'Next',
		play: 'Play the sketch',
		done: 'Open the studio',
		hear: 'Hear these chords',
		stop: 'Stop',
		steps: 'Steps',
		step: 'Step {step} of {count}: {title}',

		'idea.title': 'Make a song of your own',
		'idea.text':
			'You write words and chords, and an AI band plays and sings them as a whole song. Then you change it piece by piece, until you like all of it.',
		'idea.private':
			'Everything is made on your own computer. Nothing you write or record leaves it.',
		'idea.sent':
			'Songs are made on a server, which gets your words, chords, notes and style. Your recordings stay on this computer.',
		'idea.cannot':
			'This browser can’t make songs, because it can’t use the graphics card. Look around here, or open the studio in a current Chrome, Edge or Safari.',
		'chords.title': 'Start with chords and words',
		'chords.text':
			'Pick a few chords and write a line under them. The studio suggests the next chord and a tune for your words, so you don’t need to know theory.',
		'band.title': 'A band plays and sings it',
		'band.text':
			'Press “{make}”, and the band plays it from start to finish. It is then split into stems: vocals, drums, bass and more, so you can work on them one at a time.',
		'band.download':
			'The first time, about {size} has to be downloaded. A minute of music can take several minutes to make.',
		'band.time': 'A minute of music can take several minutes to make.',
		'again.title': 'Change only what you want',
		'again.text':
			'If you don’t like the bass in the chorus, make just that again. Each try is a take: choose the one you like, and the rest of the song stays as it was.',
		'again.note': 'A stem made alone may have other sounds in it too, so listen to a few takes.',
		'hum.title': 'Hum it and hear it played',
		'hum.text':
			'Record yourself humming, singing or playing a line. The studio finds the notes, and an AI voice or instrument performs them.',
		'hum.note': 'You can correct the notes first, or keep your recording as it is.',
		'take.title': 'Mix it and take it with you',
		'take.text':
			'Set how loud each stem is, then save the finished song. You can save the stems too, to go on in another music program.',
		'take.starter':
			'The song that is open is still a sketch: chords, words and a tune. Play it, then press “{make}” to hear the band and the singer.',
		'take.look':
			'The song that is open is still a sketch: chords, words and a tune. Play it, and change what you like.',

		// in the pictures
		you: 'You',
		song: 'The song',
		stems: 'Its stems',
		takes: 'Takes'
	},
	sv: {
		title: 'Introduktion till studion',
		show: 'Visa introduktionen',
		skip: 'Hoppa över',
		back: 'Tillbaka',
		next: 'Nästa',
		play: 'Spela skissen',
		done: 'Till studion',
		hear: 'Lyssna på ackorden',
		stop: 'Stoppa',
		steps: 'Steg',
		step: 'Steg {step} av {count}: {title}',

		'idea.title': 'Gör en egen låt',
		'idea.text':
			'Du skriver text och ackord, och ett AI-band spelar och sjunger dem som en hel låt. Sedan ändrar du den bit för bit, tills du gillar hela.',
		'idea.private': 'Allt görs på din egen dator. Inget du skriver eller spelar in lämnar den.',
		'idea.sent':
			'Låtarna görs på en server, som får din text, dina ackord och toner och din stil. Dina inspelningar stannar på den här datorn.',
		'idea.cannot':
			'Den här webbläsaren kan inte göra låtar, eftersom den inte kommer åt grafikkortet. Se dig omkring här, eller öppna studion i en aktuell Chrome, Edge eller Safari.',
		'chords.title': 'Börja med ackord och text',
		'chords.text':
			'Välj några ackord och skriv en rad under dem. Studion föreslår nästa ackord och en melodi till texten, så du behöver inte kunna musikteori.',
		'band.title': 'Ett band spelar och sjunger',
		'band.text':
			'Tryck på ”{make}”, så spelar bandet den från början till slut. Sedan delas den upp i stems: sång, trummor, bas och mer, så att du kan arbeta med en i taget.',
		'band.download':
			'Första gången behöver ungefär {size} laddas ner. En minut musik kan ta flera minuter att göra.',
		'band.time': 'En minut musik kan ta flera minuter att göra.',
		'again.title': 'Ändra bara det du vill',
		'again.text':
			'Om du inte gillar basen i refrängen gör du om bara den. Varje försök är en tagning: välj den du gillar, så förblir resten av låten som den var.',
		'again.note':
			'En stem som görs för sig kan innehålla andra ljud också, så lyssna på några tagningar.',
		'hum.title': 'Nynna en melodi och få den spelad',
		'hum.text':
			'Spela in när du nynnar, sjunger eller spelar en melodi. Studion hittar tonerna, och en AI-röst eller ett AI-instrument framför dem.',
		'hum.note': 'Du kan rätta tonerna först, eller behålla inspelningen som den är.',
		'take.title': 'Mixa låten och ta den med dig',
		'take.text':
			'Ställ in hur starkt varje stem ska höras och spara den färdiga låten. Du kan spara dess stems också, till ett annat musikprogram.',
		'take.starter':
			'Den öppna låten är än så länge en skiss: ackord, text och melodi. Spela den, och tryck sedan på ”{make}” för band och sång.',
		'take.look':
			'Den öppna låten är än så länge en skiss: ackord, text och melodi. Spela den, och ändra vad du vill.',

		you: 'Du',
		song: 'Låten',
		stems: 'Låtens stems',
		takes: 'Tagningar'
	},
	uk: {
		title: 'Знайомство зі студією',
		show: 'Показати знайомство зі студією',
		skip: 'Пропустити',
		back: 'Назад',
		next: 'Далі',
		play: 'Послухати начерк',
		done: 'До студії',
		hear: 'Послухати акорди',
		stop: 'Зупинити',
		steps: 'Кроки',
		step: 'Крок {step} з {count}: {title}',

		'idea.title': 'Створіть власну пісню',
		'idea.text':
			'Ви пишете слова й добираєте акорди, а ШІ-гурт грає і співає цілу пісню. Потім ви змінюєте її частинами, доки не сподобається вся.',
		'idea.private':
			'Усе створюється на вашому компʼютері: ні ваші слова, ні записи його не покидають.',
		'idea.sent':
			'Пісні створює сервер: він отримує ваші слова, акорди, ноти й стиль. Ваші записи лишаються на цьому компʼютері.',
		'idea.cannot':
			'Цей браузер не може створювати пісні, бо не має доступу до відеокарти. Роздивіться студію тут або відкрийте її в сучасному Chrome, Edge чи Safari.',
		'chords.title': 'Почніть з\u00a0акордів і\u00a0слів',
		'chords.text':
			'Доберіть кілька акордів і напишіть під ними рядок. Студія запропонує наступний акорд і мелодію до слів, тож теорію знати не треба.',
		'band.title': 'Гурт грає і\u00a0співає',
		'band.text':
			'Натисніть «{make}», і гурт зіграє її від початку до кінця. Потім вона розділиться на стеми: вокал, ударні, бас та інші, і з кожним можна працювати окремо.',
		'band.download':
			'Першого разу треба завантажити близько {size}. Хвилина музики може створюватися кілька хвилин.',
		'band.time': 'Хвилина музики може створюватися кілька хвилин.',
		'again.title': 'Змінюйте лише те, що\u00a0хочете',
		'again.text':
			'Якщо бас у приспіві вам не подобається, створіть наново тільки його. Кожна спроба — це дубль: виберіть найкращий, а решта пісні лишиться, як була.',
		'again.note':
			'У стемі, створеному окремо, можуть бути й інші звуки, тож послухайте кілька дублів.',
		'hum.title': 'Наспівайте, а\u00a0ШІ зіграє',
		'hum.text':
			'Запишіть мелодію: наспівайте її або зіграйте. Студія знайде в ній ноти, а ШІ виконає їх голосом чи інструментом.',
		'hum.note': 'Ноти можна спершу виправити, а можна лишити запис таким, як є.',
		'take.title': 'Зведіть пісню й\u00a0візьміть із\u00a0собою',
		'take.text':
			'Налаштуйте гучність кожного стема, а тоді збережіть готову пісню. Стеми теж можна зберегти, щоб працювати далі в іншій музичній програмі.',
		'take.starter':
			'Відкрита пісня поки що лише начерк: акорди, слова й мелодія. Послухайте її, а щоб почути гурт і голос, натисніть «{make}».',
		'take.look':
			'Відкрита пісня поки що лише начерк: акорди, слова й мелодія. Послухайте її та змінюйте що завгодно.',

		you: 'Ви',
		song: 'Пісня',
		stems: 'Її стеми',
		takes: 'Дублі'
	}
});
