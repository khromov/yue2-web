// Українська. Множина: one / few / many / other (other — для дробових чисел). Апостроф — U+02BC (ʼ).
// Терміни: пісня, текст, рядок стилю, тег, партитура (the ABC score), акорди, дубль (take), сід
// (seed), наведення (guidance), семплінг, музичні токени, музична / звукова вежа, декодер, ваги,
// рушій (engine), пресет, розвʼязувач (solver), прогін (network evaluation).
// Теги стилю й теги частин пишуться англійською: їх читає модель.

import type { ExternalCatalog } from './external';
import type { Dictionary } from './messages';

export const uk: Dictionary<'one' | 'few' | 'many' | 'other'> = {
	'meta.title': 'YuE2 Studio · безкоштовна альтернатива Suno на вашому компʼютері',
	'meta.description':
		'Безкоштовний музичний редактор у браузері. Напишіть акорди й текст, нехай модель їх зіграє та заспіває, працюйте з кожним стемом, записуйте своє та зводьте. Без облікового запису й без надсилання даних.',
	'meta.quickTitle': 'Швидка пісня · YuE2: ціла пісня з вашого тексту й стилю',
	'meta.quickDescription':
		'Створюйте цілі пісні з вокалом зі свого тексту й стилю — безкоштовно, на власному компʼютері. Без облікового запису й без надсилання даних: модель YuE2 працює просто у браузері.',

	'top.studio': 'Студія',
	'top.mode': 'Режим',
	'top.simple': 'Простий',
	'top.pro': 'Pro',
	'top.language': 'Мова',
	'top.languageAuto': 'Автоматично ({language})',

	'about.quick': 'Швидка пісня',
	'about.line1': 'Від акордів і тексту',
	'about.line2': 'до готового міксу.',
	'about.lede':
		'YuE2 Studio — безкоштовний музичний редактор, що працює на вашому компʼютері. Напишіть пісню, нехай модель її зіграє та заспіває, а далі працюйте з кожним стемом, доки пісня не стане вашою. Модель завантажується один раз; нічого з написаного вами не залишає компʼютер.',
	'about.tabs': 'Пʼять вкладок — у тому порядку, як народжується пісня',
	'about.tabSong': 'Пісня',
	'about.tabSongText':
		'Частини, акорди, текст і стиль. Слухайте акорди, щойно їх обрали, і бачте, які рядки задовгі для співу.',
	'about.tabStems': 'Стеми',
	'about.tabStemsText':
		'Модель грає весь гурт, а ви отримуєте його окремими стемами. Переробіть один із них або лише одну частину й обирайте між дублями.',
	'about.tabRecord': 'Запис',
	'about.tabRecordText':
		'Співайте чи грайте під пісню або додайте звуковий файл чи MIDI. Ваш запис стане таким самим стемом, як інші.',
	'about.tabLevels': 'Рівні',
	'about.tabLevelsText':
		'Фейдер для кожного стема: наскільки гучно, лівіше чи правіше, без звуку чи наодинці.',
	'about.tabExport': 'Експорт',
	'about.tabExportText': 'Готовий мікс у WAV або MP3, стеми окремо, акорди в MIDI.',
	'about.quickTitle': 'Потрібна лише пісня?',
	'about.quickText':
		'«Швидка пісня» створює цілу пісню з вашого тексту й стилю. Редагувати нічого не треба.',
	'about.quickLink': 'Відкрити «Швидку пісню»',
	'about.needsTitle': 'Що потрібно',
	'about.needs':
		'Компʼютер і браузер із WebGPU: свіжий Chrome, Edge чи Safari. Найкраще працює відеокарта з 8 ГБ памʼяті або більше. Модель — це 3–5 ГБ завантаження, лише першого разу.',
	'about.noScript':
		'Студії потрібен JavaScript. Увімкніть його для цієї сторінки та перезавантажте її.',
	'about.failed': 'Не вдалося завантажити студію. Перевірте зʼєднання і спробуйте ще раз.',
	'about.tryAgain': 'Спробувати ще раз',

	'hero.line1': 'Генерація музики з вокалом,',
	'hero.line2': 'безкоштовно й локально.',
	'hero.lede':
		'Безкоштовна альтернатива Suno, що працює на вашому компʼютері. Напишіть текст і стиль — і отримайте цілу пісню з вокалом. Модель завантажується один раз, і жодне ваше слово не залишає вашого компʼютера.',

	'notice.noGpu': 'Цей браузер не може запустити модель.',
	'notice.mirror': '<b>Файли моделей надходять із дзеркала:</b> <url/>, а не з Hugging Face.',
	'notice.useHf': 'Повернутися до Hugging Face',
	'notice.noGpuRemote':
		'Ви все одно можете створювати пісні на віддаленому сервері: виберіть його в розділі «Модель».',
	'notice.shared':
		'<b>Пісня з посилання вже у формі</b> — з її сідами й налаштуваннями. Створіть пісню, щоб її почути.',
	'notice.sharedFastOn': 'Швидкий режим увімкнено, як і тоді, коли пісню створили.',
	'notice.sharedFastOff': 'Швидкий режим вимкнено, як і тоді, коли пісню створили.',
	'notice.sharedOther':
		'Її створено з {made} — ця сторінка цього не запускає, тож пісня вийде іншою.',
	'notice.sharedRemote':
		'Її створено на віддаленому сервері: виберіть його в розділі «Модель», щоб створити її там знову.',
	'notice.sharedSimple':
		'<b>Пісня з посилання вже у формі.</b> Простий режим створює нові дублі: перейдіть у Pro, щоб створити саме цю пісню знову.',
	'notice.sharedMusic':
		'Її музика йде разом із посиланням: змініть форму — і буде написано нову музику.',
	'notice.sharedServer':
		'Віддалений сервер створив би її з {made}, тож пісня вийде іншою: виберіть «Цей пристрій» у розділі «Модель», щоб створити її такою, як була.',
	'notice.sharedUndo': 'Скасувати',
	'notice.sharedBroken':
		'Не вдається прочитати це посилання. Можливо, воно обрізане або з новішої версії сторінки.',
	'notice.dismiss': 'Закрити',

	'dock.working': 'Працюємо…',
	'dock.makeFromScore': 'Створити пісню за цією партитурою',
	'dock.make': 'Створити пісню',
	'dock.newTakes': 'Двох однакових дублів не буває.',
	'dock.seedsKept': 'Сіди беруться з форми.',
	'dock.seedsNew': 'Щоразу нові сіди.',
	'dock.time': 'Хвилина музики займає кілька хвилин на відеокарті ноутбука.',
	'dock.firstRun': 'Перша пісня займе більше часу: спершу завантажиться модель, лише один раз.',

	'takes.title': 'Ваші дублі',
	'how.title': 'Як це працює',
	'how.scoreTitle': 'Партитура.',
	'how.score':
		'Музична вежа пише ABC-партитуру вашої пісні: тональність, розмір, темп, частини, мелодію та акорди.',
	'how.tokensTitle': 'Музичні токени.',
	'how.tokens':
		'Керуючись стилем, текстом і власною партитурою, вона пише {rate} токенів на секунду музики.',
	'how.soundTitle': 'Звук.',
	'how.sound': 'Звукова вежа малює з них звук, а декодер рендерить його в стерео 48 кГц.',
	'how.scoreSimple':
		'Спершу модель складає партитуру вашої пісні: тональність, темп, частини, мелодію та акорди.',
	'how.musicTitle': 'Музика.',
	'how.musicSimple': 'Потім вона пише саму музику — за вашим стилем, текстом і партитурою.',
	'how.soundSimple':
		'Наостанок вона перетворює музику на звук: вашу готову пісню, яку можна слухати й завантажити.',
	'how.note':
		'Усе працює на вашому компʼютері, нічого не надсилається. Модель (3–5 ГБ) завантажується під час першого запуску й зберігається. Найкраще працюють відеокарта з 8 ГБ памʼяті або більше та свіжий Chrome, Edge чи Safari.',
	footer:
		'Моделі: <ftw/> від Ruach Studio (CC BY-NC-SA 4.0) і <map/> від m-a-p (CC BY-NC 4.0); декодери від m-a-p і Ruach Studio (CC BY-NC 4.0). Лише для некомерційного використання. Конвеєр портовано з <cpp/> (MIT). Моделі завантажуються з Hugging Face.',
	'footer.blood':
		'Рушій Blood на цьому сервері є зміненою версією, зробленою для цього проєкту. Автор Ruach Studio її не створював і не схвалював. <source>Її вихідний код</source>.',
	'footer.mp3':
		'Експорт у MP3 використовує <lame>LAME</lame> (<lgpl>LGPL</lgpl>, <source>вихідний код</source>).',
	'footer.private': 'Нічого з написаного вами нікуди не надсилається.',
	'footer.version': 'Версія <commit/>.',

	'compose.region': 'Пісня',
	'compose.title': 'Ваша пісня',
	'compose.inspiration': 'Пошук натхнення',
	'compose.inspirationPlaceholder': 'Шукайте натхнення…',
	'compose.inspirationLanguage': 'Мова пісень',
	'compose.inspirationAllLanguages': 'Усі мови',
	'compose.inspirationResults': 'Пісні',
	'compose.inspirationBrowse': {
		one: '{count} пісня для початку. Шукайте за жанром, настроєм чи словом із тексту.',
		few: '{count} пісні для початку. Шукайте за жанром, настроєм чи словом із тексту.',
		many: '{count} пісень для початку. Шукайте за жанром, настроєм чи словом із тексту.',
		other: '{count} пісні для початку. Шукайте за жанром, настроєм чи словом із тексту.'
	},
	'compose.inspirationMatches': {
		one: '{count} пісня',
		few: '{count} пісні',
		many: '{count} пісень',
		other: '{count} пісні'
	},
	'compose.inspirationMore': {
		one: 'Ще {count}: додайте слово, щоб звузити пошук',
		few: 'Ще {count}: додайте слово, щоб звузити пошук',
		many: 'Ще {count}: додайте слово, щоб звузити пошук',
		other: 'Ще {count}: додайте слово, щоб звузити пошук'
	},
	'compose.inspirationNone': 'Жодна пісня не підходить. Спробуйте жанр, настрій чи слово з тексту.',
	'compose.inspirationAi': 'Усі ці пісні написав ШІ спеціально для цього застосунку.',
	'compose.inspirationLoading': 'Завантаження пісень…',
	'compose.inspirationFailed':
		'Не вдалося завантажити пісні. Перевірте зʼєднання і спробуйте ще раз.',
	'compose.style': 'Стиль',
	'compose.browseTags': 'Переглянути теги',
	'compose.hideTags': 'Сховати теги',
	'compose.styleHint':
		'Почніть із мови (або <em>Instrumental</em>), далі жанр, голос, інструменти, настрій, тональність і BPM. Теги пишіть англійською через кому; підійдуть будь-які слова.',
	'compose.vocabHint': {
		one: 'Підказки й числа взято з <link>{count} навчального треку</link> YuE2-RS-FTW-4.6B: слово, яке модель часто зустрічала, вона розуміє.',
		few: 'Підказки й числа взято з <link>{count} навчальних треків</link> YuE2-RS-FTW-4.6B: слово, яке модель часто зустрічала, вона розуміє.',
		many: 'Підказки й числа взято з <link>{count} навчальних треків</link> YuE2-RS-FTW-4.6B: слово, яке модель часто зустрічала, вона розуміє.',
		other:
			'Підказки й числа взято з <link>{count} навчального треку</link> YuE2-RS-FTW-4.6B: слово, яке модель часто зустрічала, вона розуміє.'
	},
	'compose.vocabHintSimple': {
		one: 'Підказки й числа взято з <link>{count} треку</link>, на якому навчалася модель: що частіше вона чула слово, то краще його розуміє.',
		few: 'Підказки й числа взято з <link>{count} треків</link>, на яких навчалася модель: що частіше вона чула слово, то краще його розуміє.',
		many: 'Підказки й числа взято з <link>{count} треків</link>, на яких навчалася модель: що частіше вона чула слово, то краще його розуміє.',
		other:
			'Підказки й числа взято з <link>{count} треку</link>, на якому навчалася модель: що частіше вона чула слово, то краще його розуміє.'
	},
	'compose.wordGroups': 'Групи слів стилю',
	'compose.trainingTracks': {
		one: '{count} трек у навчальних даних',
		few: '{count} треки в навчальних даних',
		many: '{count} треків у навчальних даних',
		other: '{count} трека в навчальних даних'
	},
	'compose.lyrics': 'Текст',
	'compose.sections': {
		one: '{count} частина',
		few: '{count} частини',
		many: '{count} частин',
		other: '{count} частини'
	},
	'compose.sungLines': {
		one: '{count} співаний рядок',
		few: '{count} співані рядки',
		many: '{count} співаних рядків',
		other: '{count} співаного рядка'
	},
	'compose.insertTag': 'Вставити тег частини',
	'compose.lyricsPlaceholder':
		'[Verse]\nОдна співана фраза в рядку\n\n[Chorus]\n…\n\nЗалиште порожнім для інструменталу.',
	'compose.lyricsHint':
		'Теги частин завжди пишуться англійською, хоч би якою мовою була пісня. Один рядок — одна співана фраза; знак наголосу допоможе зі словом, яке модель часто вимовляє неправильно.',
	'compose.length': 'Тривалість, не більше',
	'compose.lengthHint':
		'Модель завершує пісню там, де пісня закінчується; це лише верхня межа. Кожна зайва секунда — це додатковий час генерації.',

	'style.placeholder': 'Мова, жанр, голос, інструменти, настрій, тональність, темп — англійською',
	'style.together': 'Часто разом із вашими тегами',
	'style.startWithLanguage': 'Почніть стиль із мови',
	'style.suggestions': 'Теги з навчальних даних',
	'style.sung': 'з них {count} зі співом',
	'style.yourTags': 'Ваші теги в навчальних даних',
	'style.known': {
		one: '{category} · {count} трек у навчальних даних, {sung} зі співом',
		few: '{category} · {count} треки в навчальних даних, {sung} зі співом',
		many: '{category} · {count} треків у навчальних даних, {sung} зі співом',
		other: '{category} · {count} трека в навчальних даних, {sung} зі співом'
	},
	'style.unknown':
		'Ваш власний тег: його немає в навчальних даних, тож модель мусить здогадуватися, що він означає',

	'category.language': 'Мова',
	'category.instrumental': 'Інструментал',
	'category.genre': 'Жанр',
	'category.voice': 'Голос',
	'category.instrument': 'Інструменти',
	'category.mood': 'Настрій',
	'category.emotion': 'Емоція',
	'category.key': 'Тональність',
	'category.tempo': 'Темп',
	'category.sound': 'Звук',
	'category.theme': 'Тема',
	'category.form': 'Форма',
	'category.trigger': 'Тригер',
	'category.other': 'Інше',

	'score.region': 'Партитура',
	'score.title': 'Партитура й акорди',
	'score.mode': 'Режим партитури',
	'score.full': 'Повна',
	'score.fullNote': 'мелодія й акорди',
	'score.melody': 'Мелодія',
	'score.melodyNote': 'вільний акомпанемент',
	'score.off': 'Вимкнена',
	'score.offNote': 'без партитури',
	'score.introOff':
		'Без партитури: музичні токени йдуть безпосередньо за стилем і текстом. Перемкніть на <em>Повна</em>, щоб спершу спланувати мелодію й акорди.',
	'score.introFull':
		'Спершу модель пише ABC-партитуру пісні: тональність, розмір, темп, частини, вокальну лінію та акорди; потім музика йде за нею. Напишіть її зараз, щоб змінити акорди й ноти до створення пісні, вставте власну або залиште поле порожнім — тоді модель напише її під час генерації.',
	'score.introMelody':
		'Спершу модель пише ABC-партитуру пісні: тональність, розмір, темп, частини й вокальну лінію; потім музика йде за нею. Напишіть її зараз, щоб змінити акорди й ноти до створення пісні, вставте власну або залиште поле порожнім — тоді модель напише її під час генерації.',
	'score.write': 'Написати партитуру',
	'score.writeNew': 'Написати нову партитуру',
	'score.stop': 'Зупинити',
	'score.transpose': 'Транспонування',
	'score.down': 'Транспонувати на півтон нижче',
	'score.up': 'Транспонувати на півтон вище',
	'score.undo': 'Скасувати зміни',
	'score.clear': 'Очистити',
	'score.key': 'Тональність',
	'score.meter': 'Розмір',
	'score.tempo': 'Темп',
	'score.edited': 'змінено',
	'score.chords': 'Акорди',
	'score.chordsHint': '· натисніть, щоб змінити всюди',
	'score.replaceChord': 'Замінити акорд {chord}',
	'score.uses': {
		one: 'трапляється {count} раз',
		few: 'трапляється {count} рази',
		many: 'трапляється {count} разів',
		other: 'трапляється {count} раза'
	},
	'score.sheet': 'Ноти',
	'score.abcText': 'Текст ABC',
	'score.writing': 'пише…',
	'score.none': 'Партитури ще немає.',
	'score.renderFailed': 'Не вдалося показати ноти: {error}',

	'pro.region': 'Розширені налаштування',
	'pro.title': 'Генерація',
	'pro.applyPreset': 'Застосувати пресет',
	'pro.presetPlaceholder': 'Застосувати пресет…',
	'pro.guidance': 'Наведення',
	'pro.cfgMusic': 'Музика (стиль)',
	'pro.cfgMusicNote': '· 1 = вимк. · −1 = за протоколом',
	'pro.cfgLyrics': 'Текст',
	'pro.same': 'таке саме',
	'pro.streams': {
		one: '{count} потік на музичний токен.',
		few: '{count} потоки на музичний токен.',
		many: '{count} потоків на музичний токен.',
		other: '{count} потоку на музичний токен.'
	},
	'pro.guidanceHint':
		'Подвійне наведення тягне до стилю й до слів із різною силою: <code>{formula}</code>. Сильніше наведення за текстом дає чіткішу вимову.',
	'pro.sampling': 'Семплінг',
	'pro.samplingScore': 'Партитура',
	'pro.samplingMusic': 'Музичні токени',
	'pro.samplingCell': '{field} ({stage})',
	'pro.temperature': 'Температура',
	'pro.topP': 'Top-p',
	'pro.topK': 'Top-k',
	'pro.repetition': 'Повтори',
	'pro.window': 'Вікно',
	'pro.minTokens': 'Мін. токенів',
	'pro.maxTokens': 'Макс. токенів',
	'pro.samplingHint':
		'Штраф за повтори ділить логіт на штраф<sup>кількість</sup> за кожну появу його id у вікні. Музичні токени йдуть по 25 на секунду; повзунок тривалості теж їх обмежує.',
	'pro.sound': 'Звук',
	'pro.steps': 'Кроки знешумлення',
	'pro.solver': 'Розвʼязувач',
	'pro.evalsHint': {
		one: '{count} прохід звуковою моделлю · {note}.',
		few: '{count} проходи звуковою моделлю · {note}.',
		many: '{count} проходів звуковою моделлю · {note}.',
		other: '{count} проходу звуковою моделлю · {note}.'
	},
	'pro.seeds': 'Сіди',
	'pro.keepSeeds': 'Зберігати ці сіди (інакше кожен запуск бере нові)',
	'pro.musicSeed': 'Сід музики',
	'pro.musicSeedNote': '· партитура й токени',
	'pro.soundSeed': 'Сід звуку',
	'pro.soundSeedNote': '· дубль',
	'pro.newSeed': 'Новий сід',
	'pro.newMusicSeed': 'Новий сід музики',
	'pro.newSoundSeed': 'Новий сід звуку',
	'pro.seedsHint':
		'−1 означає новий випадковий сід. Якщо дубль вам подобається, залиште його сід музики й змінюйте лише сід звуку, щоб отримати інші його версії.',
	'pro.scoreGuard': 'Перевірка партитури',
	'pro.replan':
		'Переписувати зламану партитуру (без тональності чи розміру), перш ніж створювати музику',
	'pro.retries': 'спроби',
	'pro.fastMode': 'Швидкий режим',
	'pro.fastKernels': 'Швидші обчислення на GPU (рушій WebGPU · GGUF)',
	'pro.fastHint':
		'Швидкий режим інакше округлює частину обчислень із рухомою комою — у межах допусків власних тестів yue2.cpp. Тому ті самі сіди дають інший дубль, ніж дали б yue2.cpp чи Ruach Studio. Вимкніть його, щоб отримати точний збіг.',
	'pro.reset': 'Скидання',
	'pro.resetButton': 'Скинути всі налаштування',
	'pro.resetHint':
		'Повертає всі налаштування до типових, зокрема мову й вибір моделі. Ваші дублі й завантажені моделі залишаться.',
	'pro.resetConfirm':
		'Скинути всі налаштування до типових? Ваші дублі й завантажені моделі залишаться.',

	'rig.region': 'Модель',
	'rig.storage': 'Сховище…',
	'rig.model': 'Модель',
	'rig.better': 'Краща',
	'rig.betterNote': 'Вища якість, але генерація довша',
	'rig.faster': 'Швидша',
	'rig.fasterNote': 'Швидкі чернетки, менший обсяг завантаження',
	'rig.fasterNoteRemote': 'Швидкі чернетки',
	'rig.nonCommercial': 'Лише для некомерційного використання',
	'rig.layers': {
		one: '{count} шар',
		few: '{count} шари',
		many: '{count} шарів',
		other: '{count} шару'
	},
	'rig.engine': 'Рушій',
	'rig.gpu': 'GPU: {adapter}',
	'rig.notYet': '{description} (поки недоступно)',
	'rig.soon': 'скоро',
	'rig.weights': 'Ваги',
	'rig.decoder': 'Декодер',
	'rig.download': 'завантаження під час першого запуску, далі — з кешу браузера',
	'rig.downloadOnce': 'завантажується лише першого разу, далі зберігається в цьому браузері',
	'rig.runOn': 'Де запускати',
	'rig.thisDevice': 'Цей пристрій',
	'rig.remote': 'Віддалений сервер',
	'rig.remoteNote':
		'Пісня створюється на віддаленому сервері, без використання ресурсів вашого пристрою. Сервіс надається за можливості, без гарантій.',
	'rig.remoteQueue': 'Черга віддаленого сервера: {count} в очікуванні',
	'rig.remoteQueueRunning':
		'Черга віддаленого сервера: {count} в очікуванні, одна пісня створюється',
	'rig.remoteDown': 'Зараз не вдається звʼязатися із сервером.',
	'rig.remoteNoModel': 'Сервер не запускає цю модель: виберіть іншу.',

	'run.region': 'Хід виконання',
	'run.stopped': 'Зупинено',
	'run.cancel': 'Скасувати',
	'run.writingScore': 'Пишемо партитуру…',
	'run.makingSong': 'Створюємо пісню…',
	'run.failed': 'Щось пішло не так',
	'run.tryAgain': 'Спробувати ще раз',
	'run.done': 'Готово',
	'run.scoreReady': 'Партитура готова до редагування.',
	'run.takeBelow': 'Ваш дубль — нижче.',
	'run.elapsed': 'Час виконання',
	'run.allStages': {
		one: '{count} етап',
		few: 'Усі {count} етапи',
		many: 'Усі {count} етапів',
		other: 'Усі {count} етапу'
	},
	'run.scorePreview': 'Партитура моделі',
	'run.showLog': 'Показати журнал ({count})',
	'run.hideLog': 'Сховати журнал ({count})',
	'run.tokens': {
		one: '{count} токен',
		few: '{count} токени',
		many: '{count} токенів',
		other: '{count} токена'
	},
	'run.musicSeconds': '{seconds} с музики',
	'run.upTo': 'до {total}',
	'run.each': '{seconds} с на кожен',
	'run.left': 'лишилося ~{time}',
	'run.remote': 'На віддаленому сервері',
	'run.remoteConnecting': 'Підключення до сервера…',
	'run.remoteAhead': {
		one: 'Перед вашою {count} пісня',
		few: 'Перед вашою {count} пісні',
		many: 'Перед вашою {count} пісень',
		other: 'Перед вашою {count} пісні'
	},
	'run.remoteNext': 'Ваша наступна',
	'run.remoteStarting': 'Запуск на сервері…',
	'run.kernels': 'Обчислення на GPU',
	'run.kernelsMusic': 'музична вежа',
	'run.kernelsSound': 'звукова вежа',
	'run.kernelsDecoder': 'декодер',
	'run.kernelFast': 'швидкі',
	'run.kernelExact': 'точні',
	'run.kernelsOff': 'точні: швидкий режим вимкнено',
	'run.kernelsUntimed': 'точні: швидкість на таких GPU ще не виміряно',
	'run.kernelsUnfit': 'точні: швидкі не працюють на цьому GPU',

	'stage.engine': 'Запуск рушія',
	'stage.tokenizer': 'Завантаження токенізатора',
	'stage.load-ar': 'Завантаження музичної вежі',
	'stage.score': 'Написання партитури',
	'stage.music': 'Написання музичних токенів',
	'stage.load-nar': 'Завантаження звукової вежі',
	'stage.sound': 'Малювання звуку',
	'stage.load-vae': 'Завантаження декодера',
	'stage.decode': 'Декодування аудіо',

	'simpleStage.engine': 'Підготовка',
	'simpleStage.tokenizer': 'Читання тексту',
	'simpleStage.load-ar': 'Завантаження музичної моделі',
	'simpleStage.score': 'Написання партитури',
	'simpleStage.music': 'Написання музики',
	'simpleStage.load-nar': 'Завантаження звукової моделі',
	'simpleStage.sound': 'Створення звуку',
	'simpleStage.load-vae': 'Завантаження аудіомоделі',
	'simpleStage.decode': 'Завершення аудіо',

	'pipeline.scoreAgain': 'Пишемо партитуру знову (спроба {n})',
	'pipeline.downloading': 'Завантажуємо {file}',
	'pipeline.uploadMusic': 'Передаємо музичну вежу на GPU ({file})',
	'pipeline.uploadSound': 'Передаємо звукову вежу на GPU ({file})',
	'pipeline.uploadDecoder': 'Передаємо декодер на GPU ({file})',
	'pipeline.graphMusic': 'Музична вежа: {graph}',
	'pipeline.graphSound': 'Звукова вежа: {graph}',
	'pipeline.graphDecoder': 'Декодер: {graph}',
	'pipeline.graphUploadMusic': 'Музична вежа: передаємо {graph} на GPU',
	'pipeline.graphUploadSound': 'Звукова вежа: передаємо {graph} на GPU',
	'pipeline.graphUploadDecoder': 'Декодер: передаємо {graph} на GPU',

	'error.engineGone': 'Цей дубль створено рушієм, якого в цій версії вже немає.',
	'error.restarted': 'Рушій перезапущено.',
	'error.unknown': 'Невідома помилка.',
	'error.unknownEngine': 'Невідомий рушій «{id}».',
	'error.deviceLost': 'Втрачено звʼязок із GPU; рушій перезапуститься перед наступною генерацією.',
	'error.remoteUnreachable':
		'Не вдається звʼязатися з віддаленим сервером. Перевірте зʼєднання або спробуйте пізніше.',
	'error.remoteBusy':
		'У вас уже є пісня на сервері. Він створює по одній пісні для кожного відвідувача: дочекайтеся, поки вона завершиться.',
	'error.remoteFull': 'Черга сервера заповнена. Спробуйте за кілька хвилин.',
	'error.remoteLost': 'Сервер втратив цю пісню (можливо, він перезапустився). Спробуйте ще раз.',
	'error.remoteNoModel': 'Віддалений сервер не запускає цю модель.',

	'take.untitled': 'Без назви',
	'take.noStyle': 'Без рядка стилю',
	'take.seeds': 'Сід музики · сід звуку',
	'take.truncatedNote': 'Один з етапів вичерпав ліміт токенів',
	'take.truncatedNoteSimple': 'Модель досягла ліміту тривалості, перш ніж пісня закінчилася',
	'take.truncated': 'обрізано на ліміті',
	'take.newTakeOf': 'новий дубль «{title}»',
	'take.downloadWav': 'Завантажити WAV',
	'take.downloadMp3': 'Завантажити MP3',
	'take.saveMp3': 'Зберегти MP3',
	'take.mp3Queued': 'MP3 у черзі',
	'take.mp3Encoding': 'Створюємо MP3',
	'take.mp3Progress': 'Створюємо MP3 {percent}',
	'take.mp3Ready': 'MP3-файл готовий до збереження',
	'take.mp3Saved': 'MP3-файл збережено',
	'take.mp3Failed': 'Не вдалося експортувати MP3.',
	'take.mp3FailedDetail': 'Не вдалося експортувати MP3: <detail/>',
	'take.share': 'Поділитися',
	'take.shareNote':
		'Скопіювати посилання із сідами й налаштуваннями цієї пісні, щоб створити її знову',
	'take.shareNoteSimple': 'Скопіювати посилання, що створює цю пісню знову',
	'take.linkCopied': 'Посилання скопійовано',
	'take.shareManual': 'Скопіюйте це посилання, щоб поділитися піснею:',
	'take.newTake': 'Новий дубль',
	'take.newTakeNote': 'Та сама музика, новий сід звуку',
	'take.newTakeNoteSimple': 'Залишає музику й змінює звук',
	'take.waitForRun': 'Спершу має завершитися поточний запуск',
	'take.remote': 'Віддалений сервер',
	'take.reuse': 'Редагувати й використати знову',
	'take.replayJson': 'JSON для повтору',
	'take.delete': 'Видалити',
	'take.details': 'Подробиці',
	'take.made': 'Створено',
	'take.madeIn': 'Час генерації',
	'take.madeInValue': '{time} ({factor}× тривалості пісні)',
	'take.score': 'Партитура',
	'take.scoreValue': {
		one: '{count} токен, {rate} ток/с',
		few: '{count} токени, {rate} ток/с',
		many: '{count} токенів, {rate} ток/с',
		other: '{count} токена, {rate} ток/с'
	},
	'take.music': 'Музичні токени',
	'take.musicValue': '{tokens}, {ms} мс/крок на {streams}',
	'take.tokens': {
		one: '{count} токен',
		few: '{count} токени',
		many: '{count} токенів',
		other: '{count} токена'
	},
	'take.streams': {
		one: '{count} потік',
		few: '{count} потоки',
		many: '{count} потоків',
		other: '{count} потоку'
	},
	'take.prefill': 'Префіл',
	'take.rate': '{rate} ток/с',
	'take.sound': 'Звук',
	'take.soundValue': '{evaluations}, {each} на кожен ({solver}, {steps})',
	'take.evaluations': {
		one: '{count} прогін',
		few: '{count} прогони',
		many: '{count} прогонів',
		other: '{count} прогону'
	},
	'take.steps': {
		one: '{count} крок',
		few: '{count} кроки',
		many: '{count} кроків',
		other: '{count} кроку'
	},
	'take.decoder': 'Декодер',
	'take.decoderValue': '{seconds} с на хвилину аудіо',
	'take.kernels': 'Обчислення',
	'take.kernelsFast': 'швидкі (округлення відрізняється від yue2.cpp)',
	'take.kernelsExact': 'точні (як у yue2.cpp за тих самих сідів)',
	'take.guidance': 'Наведення',
	'take.guidanceLyrics': '{cfg} / текст {lyrics}',

	'player.play': 'Відтворити «{title}»',
	'player.pause': 'Призупинити «{title}»',
	'player.position': 'Позиція в «{title}»',
	'player.time': '{time} з {total}',

	'compare.title': 'Порівняння запусків',
	'compare.note':
		'Швидкість кожного дубля на цьому пристрої — щоб порівняти обидва рушії та квантизації. Найкраще порівнювати запуски з однаковими налаштуваннями.',
	'compare.take': 'Дубль',
	'compare.engine': 'Рушій',
	'compare.model': 'Модель',
	'compare.length': 'Тривалість',
	'compare.score': 'Партитура ток/с',
	'compare.scoreNote': 'Токенів партитури за секунду',
	'compare.music': 'Музика мс/крок',
	'compare.musicNote': 'Мілісекунд на крок музичних токенів (усі потоки наведення)',
	'compare.prefill': 'Префіл ток/с',
	'compare.prefillNote': 'Токенів префілу за секунду',
	'compare.sound': 'Звук /прогін',
	'compare.soundNote': 'Секунд на прогін звукової вежі',
	'compare.vae': 'VAE с/хв',
	'compare.vaeNote': 'Секунд декодера на хвилину аудіо',
	'compare.total': 'Усього',

	'storage.title': 'Сховище',
	'storage.close': 'Закрити',
	'storage.lead':
		'Файли моделей завантажуються один раз і зберігаються в приватному сховищі браузера для цього сайту.',
	'storage.usage': 'Використано {usage} з {quota} доступних.',
	'storage.evict': 'Браузер може видалити їх, якщо забракне місця.',
	'storage.old': 'стара версія',
	'storage.partial': 'неповний',
	'storage.delete': 'Видалити',
	'storage.total': {
		one: '<size/> у {count} файлі',
		few: '<size/> у {count} файлах',
		many: '<size/> у {count} файлах',
		other: '<size/> у {count} файла'
	},
	'storage.deleteAll': 'Видалити все',
	'storage.confirmDeleteAll':
		'Видалити всі завантажені файли моделей? Їх буде завантажено знову, коли знадобляться.',
	'storage.empty': 'Ще нічого не завантажено.',
	'storage.mirror': 'Розширене: локальне дзеркало моделей',
	'storage.mirrorHint':
		'Читати файли моделей із локального сервера зі структурою <code>{layout}</code> (з підтримкою CORS і Range) замість Hugging Face. Прочитані так файли не кешуються.',
	'storage.use': 'Застосувати',
	'storage.reset': 'Скинути',
	'storage.using': 'Використовується <code>{url}</code>',

	'unit.B': 'Б',
	'unit.KB': 'КБ',
	'unit.MB': 'МБ',
	'unit.GB': 'ГБ',
	'unit.TB': 'ТБ',
	'unit.ms': '{value} мс',
	'unit.s': '{value} с',
	'unit.perSecond': '{value}/с'
};

export const ukExternal: ExternalCatalog = {
	// models
	'Ruach Studio’s depth-upscaled YuE2 (38 layers), trained further on 6,648 h of music.':
		'Поглиблена версія YuE2 від Ruach Studio (38 шарів), донавчена на 6 648 год музики.',
	'The original lyrics-to-song model by m-a-p (28 layers).':
		'Оригінальна модель «текст у пісню» від m-a-p (28 шарів).',

	// presets and solvers
	'Ruach Studio · Music up to 8:00': 'Ruach Studio · Музика до 8:00',
	'Fast draft': 'Швидка чернетка',
	'm-a-p reference': 'm-a-p (еталон)',
	'Multistep (AB2)': 'Багатокроковий (AB2)',
	Midpoint: 'Середня точка',
	Heun: 'Heun',
	Euler: 'Euler',
	'Ruach Studio default': 'типовий у Ruach Studio',
	'second order': 'другого порядку',
	'first order': 'першого порядку',

	// engines
	'Hand-written WebGPU kernels running the official GGUF quantizations, streamed straight from Hugging Face.':
		'Написані вручну шейдери WebGPU виконують офіційні GGUF-квантизації, що надходять просто з Hugging Face.',
	'onnxruntime-web on the WebGPU execution provider, running ONNX exports of the models.':
		'onnxruntime-web із виконавчим провайдером WebGPU запускає ONNX-експорти моделей.',
	'A stand-in engine for testing the interface: no GPU, no download, sine tones.':
		'Рушій-заглушка для перевірки інтерфейсу: без GPU, без завантажень, синусоїдні тони.',
	'official quant, up to 2.2 GB of weights on the GPU per tower; validated against yue2.cpp':
		'офіційна квантизація, до 2,2 ГБ ваг на GPU на одну вежу; звірено з yue2.cpp',
	'recommended by the authors, up to 3.0 GB per tower; Q8_0 path validated on synthetic tensors only':
		'рекомендовано авторами, до 3,0 ГБ на вежу; шлях Q8_0 перевірено лише на синтетичних тензорах',
	'Serveurperso GGUF, up to 1.8 GB of weights on the GPU per tower; validated against yue2.cpp':
		'GGUF від Serveurperso, до 1,8 ГБ ваг на GPU на одну вежу; звірено з yue2.cpp',
	'Serveurperso GGUF, up to 2.4 GB per tower; Q8_0 path validated on synthetic tensors only':
		'GGUF від Serveurperso, до 2,4 ГБ на вежу; шлях Q8_0 перевірено лише на синтетичних тензорах',
	'float32, ~0.25 GB of weights + ~0.55 GB of tile buffers':
		'float32, ~0,25 ГБ ваг + ~0,55 ГБ буферів для тайлів',
	'float32, ~0.77 GB of weights + ~0.62 GB of tile buffers':
		'float32, ~0,77 ГБ ваг + ~0,62 ГБ буферів для тайлів',
	'Ruach Studio’s pick of the x3 decoders; float32, ~0.77 GB of weights + ~0.62 GB of tile buffers':
		'вибір Ruach Studio серед декодерів x3; float32, ~0,77 ГБ ваг + ~0,62 ГБ буферів для тайлів',
	'8-bit weights in blocks of 32 (as GGUF Q8_0); recommended':
		'8-бітні ваги блоками по 32 (як у GGUF Q8_0); рекомендовано',
	'4-bit weights: smaller and lower quality, not recommended for the 4.6B':
		'4-бітні ваги: менші й гірші за якістю, не рекомендовано для 4.6B',

	// the WebGPU check
	'This browser has no WebGPU. Use a recent Chrome or Edge, Safari 26+, or Firefox 141+ on Windows.':
		'У цьому браузері немає WebGPU. Скористайтеся свіжим Chrome чи Edge, Safari 26+ або Firefox 141+ у Windows.',
	'WebGPU is present but no GPU adapter is available.':
		'WebGPU є, але немає доступного GPU-адаптера.',

	// request validation
	'The style, lyrics and score must be text.': 'Стиль, текст і партитура мають бути текстом.',
	'Write a style line, lyrics, or both.': 'Напишіть рядок стилю, текст або і те, й інше.',
	'Unknown score mode.': 'Невідомий режим партитури.',
	'Unknown solver.': 'Невідомий розвʼязувач.',
	'The length must be at least one second.': 'Тривалість має бути щонайменше одна секунда.',
	'Steps must be an integer from 1 to 200.': 'Кількість кроків має бути цілим числом від 1 до 200.',
	'Guidance must be in (0, 10], or −1 for the protocol default.':
		'Наведення має бути в межах (0, 10] або −1 — за протоколом.',
	'Lyrics guidance must be in [0, 10].': 'Наведення за текстом має бути в межах [0, 10].',
	'Seeds must be whole numbers (−1 draws a new one).':
		'Сіди мають бути цілими числами (−1 бере новий).',
	'Fast mode must be on or off.': 'Швидкий режим має бути ввімкнений або вимкнений.',
	'Score retries must be a whole number from 0 to 8.':
		'Кількість спроб для партитури має бути цілим числом від 0 до 8.',
	'The music tokens to replay are not valid codec values (0–32767).':
		'Музичні токени для повтору не є коректними значеннями кодека (0–32767).',
	'Score sampling is outside the protocol bounds': 'Семплінг партитури виходить за межі протоколу',
	'Music token sampling is outside the protocol bounds':
		'Семплінг музичних токенів виходить за межі протоколу',

	// the engine worker and its client
	'The engine worker crashed.': 'Фоновий процес рушія аварійно завершився.',
	'The engine worker sent a broken message.':
		'Фоновий процес рушія надіслав пошкоджене повідомлення.',
	'The engine worker has stopped.': 'Фоновий процес рушія зупинився.',
	'The engine was stopped.': 'Рушій зупинено.',
	'Unknown error.': 'Невідома помилка.',

	// the pipeline's stage lines
	'Starting the engine': 'Запускаємо рушій',
	'Loading the tokenizer': 'Завантажуємо токенізатор',
	'Loading the music tower': 'Завантажуємо музичну вежу',
	'Loading the sound tower': 'Завантажуємо звукову вежу',
	'Loading the decoder': 'Завантажуємо декодер',
	'Writing the score': 'Пишемо партитуру',
	'Writing the musical tokens': 'Пишемо музичні токени',
	'Reading the musical tokens': 'Читаємо музичні токени',
	'Painting the sound': 'Малюємо звук',
	'Decoding the audio': 'Декодуємо аудіо'
};
