// The words read aloud: the key in the bar at the top, what opens from it, and the voices in Settings.

import { defineTexts } from './index';

export const voiceTexts = defineTexts({
	en: {
		// the key says what it is for, and once it is on, that it is
		off: 'Read the words aloud',
		on: 'The words are read aloud',
		title: 'Words read aloud',
		'way.off': 'Off',
		'way.read': 'Read',
		'way.sing': 'Sing',
		'about.off':
			'Where nobody sings yet, a voice can say the words while the song plays. Only you hear it: it is in no take and no export.',
		'about.read': 'A voice says the words on the beat, close to the notes of your chords.',
		'about.sing':
			'A voice sings the words to the tune. The instrument that has the tune is quiet meanwhile.',
		first: 'The first time {size} are downloaded, once.',
		downloading: 'Downloading the voice',
		of: '{done} of {size}',
		lost: 'Waiting for the connection',
		loading: 'Getting the voice ready',
		'nothing.no-words': 'There are no words to read. Write some in the Song tab.',
		'nothing.all-sung':
			'All sections with words are sung already, so there is nothing left to read.',
		'silent.en': 'There is no English voice yet: lines in English stay silent.',
		'silent.sv': 'There is no Swedish voice yet: lines in Swedish stay silent.',
		'silent.uk': 'There is no Ukrainian voice yet: lines in Ukrainian stay silent.',
		// below what went wrong with one voice, while another goes on
		'without.en': 'Until then, lines in English stay silent.',
		'without.sv': 'Until then, lines in Swedish stay silent.',
		'without.uk': 'Until then, lines in Ukrainian stay silent.',
		volume: 'Volume',
		'keys.toggle': 'Read the words aloud, or not',
		'said.off': 'Words read aloud: off',
		'said.on': 'Words read aloud: on',
		row: 'Words aloud',

		// Settings
		'settings.label': 'Words read aloud',
		'settings.text':
			'Where nobody sings yet, a voice says or sings the words. It works on the processor, beside anything else, and is in nothing you export.',
		'settings.en': 'English',
		'settings.sv': 'Swedish',
		'settings.uk': 'Ukrainian',
		'settings.cmudict':
			'How words are pronounced comes from the CMU Pronouncing Dictionary, BSD licence.',
		'settings.stresses':
			'It learned from the Ukrainian Emotional Dataset, CC BY 4.0. Where words are stressed comes from ukrainian-word-stress, MIT.'
	},
	sv: {
		off: 'Läs upp orden',
		on: 'Orden läses upp',
		title: 'Orden läses upp',
		'way.off': 'Av',
		'way.read': 'Läs',
		'way.sing': 'Sjung',
		'about.off':
			'Där ingen sjunger än kan en röst säga orden medan låten spelas. Bara du hör den: den finns inte i någon tagning och inte i någon export.',
		'about.read': 'En röst säger orden i takt, nära tonerna i dina ackord.',
		'about.sing':
			'En röst sjunger orden till melodin. Instrumentet som spelar melodin är tyst under tiden.',
		first: 'Första gången laddas {size} ner, en enda gång.',
		downloading: 'Laddar ner rösten',
		of: '{done} av {size}',
		lost: 'Väntar på anslutningen',
		loading: 'Gör rösten redo',
		'nothing.no-words': 'Det finns inga ord att läsa. Skriv några på fliken Låt.',
		'nothing.all-sung': 'Alla delar med ord sjungs redan, så det finns inget kvar att läsa.',
		'silent.en': 'Det finns ingen engelsk röst än: rader på engelska är tysta.',
		'silent.sv': 'Det finns ingen svensk röst än: rader på svenska är tysta.',
		'silent.uk': 'Det finns ingen ukrainsk röst än: rader på ukrainska är tysta.',
		'without.en': 'Till dess är rader på engelska tysta.',
		'without.sv': 'Till dess är rader på svenska tysta.',
		'without.uk': 'Till dess är rader på ukrainska tysta.',
		volume: 'Volym',
		'keys.toggle': 'Läs upp orden, eller låt bli',
		'said.off': 'Uppläsning av orden: av',
		'said.on': 'Uppläsning av orden: på',
		row: 'Orden upplästa',

		'settings.label': 'Orden läses upp',
		'settings.text':
			'Där ingen sjunger än säger eller sjunger en röst orden. Det görs på processorn, vid sidan av allt annat, och finns inte i något du exporterar.',
		'settings.en': 'Engelska',
		'settings.sv': 'Svenska',
		'settings.uk': 'Ukrainska',
		'settings.cmudict': 'Hur orden uttalas kommer från CMU Pronouncing Dictionary, BSD-licens.',
		'settings.stresses':
			'Den har lärt sig av Ukrainian Emotional Dataset, CC BY 4.0. Var orden betonas kommer från ukrainian-word-stress, MIT.'
	},
	uk: {
		off: 'Читати слова вголос',
		on: 'Слова читаються вголос',
		title: 'Слова вголос',
		'way.off': 'Вимкнено',
		'way.read': 'Читати',
		'way.sing': 'Співати',
		'about.off':
			'Там, де ще ніхто не співає, голос може промовляти слова, поки грає пісня. Його чуєте лише ви: він не потрапляє ні в дублі, ні в експорт.',
		'about.read': 'Голос промовляє слова в ритмі, близько до нот ваших акордів.',
		'about.sing': 'Голос співає слова на мелодію. Інструмент, що грає мелодію, тим часом мовчить.',
		first: 'Першого разу буде завантажено {size}, лише один раз.',
		downloading: 'Завантажує голос',
		of: '{done} з {size}',
		lost: 'Чекає на зʼєднання',
		loading: 'Готує голос',
		'nothing.no-words': 'Немає слів, які можна прочитати. Напишіть їх на вкладці «Пісня».',
		'nothing.all-sung': 'Усі частини зі словами вже співаються, тож читати більше нічого.',
		'silent.en': 'Англійського голосу ще немає: рядки англійською мовчать.',
		'silent.sv': 'Шведського голосу ще немає: рядки шведською мовчать.',
		'silent.uk': 'Українського голосу ще немає: рядки українською мовчать.',
		'without.en': 'Доти рядки англійською мовчатимуть.',
		'without.sv': 'Доти рядки шведською мовчатимуть.',
		'without.uk': 'Доти рядки українською мовчатимуть.',
		volume: 'Гучність',
		'keys.toggle': 'Читати слова вголос чи ні',
		'said.off': 'Читання слів уголос: вимкнено',
		'said.on': 'Читання слів уголос: увімкнено',
		row: 'Слова вголос',

		'settings.label': 'Слова вголос',
		'settings.text':
			'Там, де ще ніхто не співає, голос промовляє або співає слова. Він працює на процесорі, поруч з усім іншим, і не потрапляє в експорт.',
		'settings.en': 'Англійська',
		'settings.sv': 'Шведська',
		'settings.uk': 'Українська',
		'settings.cmudict': 'Вимову слів узято зі словника CMU Pronouncing Dictionary, ліцензія BSD.',
		'settings.stresses':
			'Голос навчено на Ukrainian Emotional Dataset, CC BY 4.0. Наголоси взято з ukrainian-word-stress, MIT.'
	}
});
