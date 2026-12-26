// Words every tab of the studio uses: the kinds of stems and sections, what is counted, and the
// verbs of common buttons. One word for one thing in each language: sv tagning, takt, taktslag,
// spår (track); uk дубль, такт, доля, доріжка.

import { defineTexts } from './index';

export const commonTexts = defineTexts({
	en: {
		// kinds of stems (StemKind)
		'stem.vocals': 'Vocals',
		'stem.drums': 'Drums',
		'stem.bass': 'Bass',
		'stem.guitar': 'Guitar',
		'stem.piano': 'Piano',
		'stem.keys': 'Keys',
		'stem.strings': 'Strings',
		'stem.lead': 'Lead',
		'stem.other': 'Other',
		'stem.recording': 'Recording',

		// kinds of sections (SectionKind)
		'section.intro': 'Intro',
		'section.verse': 'Verse',
		'section.pre-chorus': 'Pre-chorus',
		'section.chorus': 'Chorus',
		'section.post-chorus': 'Post-chorus',
		'section.bridge': 'Bridge',
		'section.lead': 'Solo',
		'section.interlude': 'Interlude',
		'section.outro': 'Outro',

		// what is counted
		bars: { one: '{count} bar', other: '{count} bars' },
		beats: { one: '{count} beat', other: '{count} beats' },
		takes: { one: '{count} take', other: '{count} takes' },

		// buttons
		undo: 'Undo',
		redo: 'Redo',
		undoWhat: 'Undo: {what}',
		redoWhat: 'Redo: {what}',
		cancel: 'Cancel',
		stop: 'Stop',
		'on.voice': 'A voice',
		'on.instrument': 'An instrument',
		play: 'Play',
		delete: 'Delete',
		duplicate: 'Duplicate',
		rename: 'Rename',
		done: 'Done',
		tryAgain: 'Try again',

		// how long a download still takes, after how much of it is here: "1.2 GB of 4.3 GB, 6 min left".
		// Short, or it takes two lines in the list of jobs
		'left.minutes': '{count} min left',
		'left.hours': '{count} h left',

		less: '{what}: less',
		more: '{what}: more',

		// a stretch of sections: "Verse 1 to Chorus 1"
		run: '{first} to {last}',

		take: 'Take {n}',

		// how a take came out (ui/shared/findings.ts)
		'finding.ends-early': 'Stops before the end',
		'finding.many-others': 'Many other sounds in it',
		'finding.some-others': 'Some other sounds in it',
		'finding.other-notes': 'Hardly follows its notes',
		'finding.drifts': 'Runs off the tempo',
		'finding.slips': 'Out of time at its end',
		'finding.unsure': 'Its beat may be off',
		'finding.older': 'For an older version',
		'finding.clean': 'Clean',
		'finding.its-notes': 'Follows its notes',

		// what notes are played on (audio/instruments.ts)
		'instrument.piano': 'Piano',
		'instrument.electric-piano': 'Electric piano',
		'instrument.guitar': 'Guitar',
		'instrument.bass': 'Bass',
		'instrument.pad': 'Soft synth',
		'instrument.strings': 'Strings',
		'instrument.lead': 'Synth lead',
		'instrument.drums': 'Drums',

		// a take played or sung anew by the model, from its notes
		aiStem: 'AI stem',
		takeOf: 'Take {n} of {count}',

		// making it, and making it again
		'make.song': 'Make the song',
		'make.changed': { one: 'Make {count} changed section', other: 'Make {count} changed sections' },
		'make.songAgain': 'Make the whole song again',
		'make.sectionAgain': 'Make this section again',
		// where the beat of its song was not found, and with it the places to cut
		'make.unsure':
			'The beat of this song was hard to find, so the joins may be heard. Making all of it again is safer.',

		// what is sung where nobody wrote a tune (make/tunes.ts)
		tune: 'Tune of the voice',
		'tune.new': 'New',
		'tune.newNote': 'Another tune for each take',
		'tune.same': 'As now',
		'tune.sameNote': 'The one that is sung now; a new one where there is none yet',
		'tune.none': 'Free',
		'tune.noneNote': 'The singer finds one, and may leave words out',
		'make.takes': { one: 'Make {count} take', other: 'Make {count} takes' }
	},
	sv: {
		'stem.vocals': 'Sång',
		'stem.drums': 'Trummor',
		'stem.bass': 'Bas',
		'stem.guitar': 'Gitarr',
		'stem.piano': 'Piano',
		'stem.keys': 'Klaviatur',
		'stem.strings': 'Stråkar',
		'stem.lead': 'Solo',
		'stem.other': 'Övrigt',
		'stem.recording': 'Inspelning',

		'section.intro': 'Intro',
		'section.verse': 'Vers',
		'section.pre-chorus': 'Brygga',
		'section.chorus': 'Refräng',
		'section.post-chorus': 'Efterrefräng',
		'section.bridge': 'Stick',
		'section.lead': 'Solo',
		'section.interlude': 'Mellanspel',
		'section.outro': 'Outro',

		bars: { one: '{count} takt', other: '{count} takter' },
		beats: { one: '{count} taktslag', other: '{count} taktslag' },
		takes: { one: '{count} tagning', other: '{count} tagningar' },

		undo: 'Ångra',
		redo: 'Gör om',
		undoWhat: 'Ångra: {what}',
		redoWhat: 'Gör om: {what}',
		cancel: 'Avbryt',
		stop: 'Stoppa',
		'on.voice': 'En röst',
		'on.instrument': 'Ett instrument',
		play: 'Spela',
		delete: 'Ta bort',
		duplicate: 'Duplicera',
		rename: 'Byt namn',
		done: 'Klar',
		tryAgain: 'Försök igen',

		'left.minutes': '{count} min kvar',
		'left.hours': '{count} tim kvar',

		less: '{what}: mindre',
		more: '{what}: mer',

		run: '{first} till {last}',

		take: 'Tagning {n}',

		'finding.ends-early': 'Slutar för tidigt',
		'finding.many-others': 'Många andra ljud i den',
		'finding.some-others': 'En del andra ljud i den',
		'finding.other-notes': 'Följer knappt sina toner',
		'finding.drifts': 'Glider från tempot',
		'finding.slips': 'Ur takt på slutet',
		'finding.unsure': 'Takten kan ligga fel',
		'finding.older': 'För en äldre version',
		'finding.clean': 'Ren',
		'finding.its-notes': 'Följer sina toner',

		'instrument.piano': 'Piano',
		'instrument.electric-piano': 'Elpiano',
		'instrument.guitar': 'Gitarr',
		'instrument.bass': 'Bas',
		'instrument.pad': 'Mjuk synt',
		'instrument.strings': 'Stråkar',
		'instrument.lead': 'Synt, solo',
		'instrument.drums': 'Trummor',

		aiStem: 'AI-stem',
		takeOf: 'Tagning {n} av {count}',

		'make.song': 'Gör låten',
		'make.changed': { one: 'Gör {count} ändrad del', other: 'Gör {count} ändrade delar' },
		'make.songAgain': 'Gör om hela låten',
		'make.sectionAgain': 'Gör om den här delen',
		'make.unsure':
			'Takten i den här låten var svår att hitta, så skarvarna kan höras. Säkrare är att göra om allt.',

		tune: 'Sångens melodi',
		'tune.new': 'Ny',
		'tune.newNote': 'En ny melodi för varje tagning',
		'tune.same': 'Som nu',
		'tune.sameNote': 'Den som sjungs nu; en ny där det inte finns någon än',
		'tune.none': 'Fri',
		'tune.noneNote': 'Sångaren hittar en själv och kan hoppa över ord',
		'make.takes': { one: 'Gör {count} tagning', other: 'Gör {count} tagningar' }
	},
	uk: {
		'stem.vocals': 'Вокал',
		'stem.drums': 'Ударні',
		'stem.bass': 'Бас',
		'stem.guitar': 'Гітара',
		'stem.piano': 'Фортепіано',
		'stem.keys': 'Клавішні',
		'stem.strings': 'Струнні',
		'stem.lead': 'Соло',
		'stem.other': 'Інше',
		'stem.recording': 'Запис',

		'section.intro': 'Вступ',
		'section.verse': 'Куплет',
		'section.pre-chorus': 'Передприспів',
		'section.chorus': 'Приспів',
		'section.post-chorus': 'Післяприспів',
		'section.bridge': 'Бридж',
		'section.lead': 'Соло',
		'section.interlude': 'Програш',
		'section.outro': 'Завершення',

		bars: {
			one: '{count} такт',
			few: '{count} такти',
			many: '{count} тактів',
			other: '{count} такту'
		},
		beats: {
			one: '{count} доля',
			few: '{count} долі',
			many: '{count} долей',
			other: '{count} долі'
		},
		takes: {
			one: '{count} дубль',
			few: '{count} дублі',
			many: '{count} дублів',
			other: '{count} дубля'
		},

		undo: 'Скасувати',
		redo: 'Повторити',
		undoWhat: 'Скасувати: {what}',
		redoWhat: 'Повторити: {what}',
		cancel: 'Скасувати',
		stop: 'Зупинити',
		'on.voice': 'Голос',
		'on.instrument': 'Інструмент',
		play: 'Грати',
		delete: 'Видалити',
		duplicate: 'Дублювати',
		rename: 'Перейменувати',
		done: 'Готово',
		tryAgain: 'Спробувати ще раз',

		'left.minutes': 'ще {count} хв',
		'left.hours': 'ще {count} год',

		less: '{what}: менше',
		more: '{what}: більше',

		run: '{first} – {last}',

		take: 'Дубль {n}',

		'finding.ends-early': 'Обривається до кінця',
		'finding.many-others': 'Багато сторонніх звуків',
		'finding.some-others': 'Є сторонні звуки',
		'finding.other-notes': 'Майже не тримається своїх нот',
		'finding.drifts': 'Збивається з темпу',
		'finding.slips': 'Наприкінці не в такт',
		'finding.unsure': 'Може не збігатися з долями',
		'finding.older': 'Для старішої версії',
		'finding.clean': 'Чисто',
		'finding.its-notes': 'Тримається своїх нот',

		'instrument.piano': 'Фортепіано',
		'instrument.electric-piano': 'Електропіано',
		'instrument.guitar': 'Гітара',
		'instrument.bass': 'Бас',
		'instrument.pad': 'Мʼякий синтезатор',
		'instrument.strings': 'Струнні',
		'instrument.lead': 'Синтезатор, соло',
		'instrument.drums': 'Ударні',

		aiStem: 'ШІ-стем',
		takeOf: 'Дубль {n} з {count}',

		'make.song': 'Створити пісню',
		'make.changed': {
			one: 'Створити {count} змінену частину',
			few: 'Створити {count} змінені частини',
			many: 'Створити {count} змінених частин',
			other: 'Створити {count} зміненої частини'
		},
		'make.songAgain': 'Створити всю пісню наново',
		'make.sectionAgain': 'Створити цю частину наново',
		'make.unsure':
			'Ритм цієї пісні було важко визначити, тож стики може бути чути. Надійніше створити все наново.',

		tune: 'Мелодія голосу',
		'tune.new': 'Нова',
		'tune.newNote': 'Для кожного дубля інша мелодія',
		'tune.same': 'Та сама',
		'tune.sameNote': 'Та, яку співають тепер; нова, де її ще немає',
		'tune.none': 'Вільна',
		'tune.noneNote': 'Співак знайде її сам і може пропустити слова',
		'make.takes': {
			one: 'Створити {count} дубль',
			few: 'Створити {count} дублі',
			many: 'Створити {count} дублів',
			other: 'Створити {count} дубля'
		}
	}
});
