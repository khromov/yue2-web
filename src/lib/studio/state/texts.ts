// The words for the state's codes: what undo would undo, what a job is and does, why something
// can't be made, and what went wrong with what to do about it. Every tab shows some of them, so they are
// here once. As in the other texts files (studio/i18n): sv tagning, takt, del (section), spår;
// uk дубль, такт, частина, доріжка.

import { defineTexts } from '../i18n';
import type { StaleReason } from '../make/stale';
import type { ReadOnlyReason } from '../store/errors';
import type { EditLabel } from './editing';
import type { ErrorCode, StudioError, WayOut } from './errors';
import type { JobKind, Refusal } from './orders';
import type { Doing, StepId } from './progress';
import type { NotInPlace } from './recipes';

export const stateTexts = defineTexts({
	en: {
		untitled: 'Untitled',
		copyOf: '{name}, copy',

		// after "Undo: "
		'edit.name': 'name',
		'edit.style': 'style',
		'edit.strength': 'strength',
		'edit.tempo': 'tempo',
		'edit.meter': 'time signature',
		'edit.key': 'key',
		'edit.transpose': 'transpose the song',
		'edit.section.add': 'add a section',
		'edit.section.copy': 'copy a section',
		'edit.section.move': 'move a section',
		'edit.section.remove': 'delete a section',
		'edit.section.back': 'bring a section back',
		'edit.section.bars': 'length of a section',
		'edit.section.split': 'split a section',
		'edit.section.kind': 'kind of section',
		'edit.section.strength': 'strength of a section',
		'edit.lyrics': 'lyrics',
		'edit.chords': 'chords',
		'edit.tune': 'tune',
		'edit.track.add': 'add a track',
		'edit.track.remove': 'delete a track',
		'edit.track.move': 'move a track',
		'edit.track.name': 'name of a track',
		'edit.track.on': 'what is recorded on a track',
		'edit.track.style': 'style of a track',
		'edit.level': 'level',
		'edit.pan': 'pan',
		'edit.mute': 'mute',
		'edit.solo': 'solo',
		'edit.mix': 'all levels',
		'edit.clip.move': 'move a clip',
		'edit.clip.trim': 'trim a clip',
		'edit.clip.copy': 'copy a clip',
		'edit.clip.split': 'split a clip',
		'edit.clip.remove': 'delete a clip',
		'edit.clip.gain': 'level of a clip',
		'edit.clip.fade': 'fade of a clip',
		'edit.take.choose': 'choice of take',
		'edit.take.keep': 'mark a take',
		'edit.take.remove': 'delete a take',
		'edit.take.nudge': 'move a take in time',
		'edit.take.fit': 'timing of a take',
		'edit.song.use': 'choice of take',
		'edit.song.remove': 'delete a take of the song',
		'edit.notes': 'notes',
		'edit.instrument': 'instrument',
		'edit.record': 'use of the recording',
		'edit.import': 'import',
		'edit.made.song': 'use of a new take',
		'edit.made.sections': 'use of a new take',
		'edit.made.stem': 'use of a new take',
		'edit.made.split': 'new stems',
		'edit.made.notes': 'notes found',
		'edit.made.measure': 'tempo and key found',

		// jobs, as a heading
		'job.song': 'The whole song',
		'job.sections': 'A section again',
		'job.stem': 'One stem alone',
		'job.split': 'Split into stems',
		'job.notes': 'Find the notes',
		'job.measure': 'Find tempo and key',

		// what a job does now
		'step.fetch': 'Downloading',
		'step.write': 'Writing the music',
		'step.paint': 'Making the sound',
		'step.align': 'Finding the beat',
		'step.split': 'Splitting into stems',
		'step.listen': 'Listening',
		'step.save': 'Saving',
		'doing.wait': 'Waiting for the server',
		'doing.download': 'Downloading',
		'doing.reconnect': 'No connection, trying again',
		'doing.busy': 'Download site busy, trying again',
		'doing.load': 'Loading',

		// why it was made by itself and not in the song
		'notInPlace.no-song': 'There is no song yet to put it back into.',
		'notInPlace.whole': 'It is the whole song.',
		'notInPlace.tempo': 'The song was made in another tempo.',
		'notInPlace.meter': 'The song was made in another time signature.',
		'notInPlace.key': 'The song was made in another key.',
		'notInPlace.too-short': 'The song ends before this section.',
		'notInPlace.not-in-song': 'The section beside it is new and not in the song yet.',
		'notInPlace.moved': 'The sections beside it have moved since the song was made.',
		'notInPlace.longer': 'The section before it is longer now than in the song.',
		'notInPlace.other-model': 'The song was made with a model that can’t run here.',

		// what has changed since a take was made
		'stale.tempo': 'tempo',
		'stale.meter': 'time signature',
		'stale.key': 'key',
		'stale.style': 'style',
		'stale.kind': 'kind of section',
		'stale.bars': 'length',
		'stale.chords': 'chords',
		'stale.melody': 'tune',
		'stale.lyrics': 'lyrics',
		'stale.unknown': 'something',

		// why it can only be looked at
		'readOnly.busy': 'This song is open in another tab. Here you can only look and listen.',
		'readOnly.lost': 'Another tab has taken over this song. Here you can only look and listen.',
		'readOnly.newer': 'This song was made with a later version of the studio. Reload the page.',
		'readOnly.gone': 'This song was deleted in another tab.',
		'readOnly.closed': 'No song is open.',

		// why nothing can be made
		'refusal.opening': 'The song is still being opened.',
		'refusal.read-only': 'This song can’t be changed here.',
		'refusal.no-storage':
			'This browser keeps no files for the page, so nothing can be made. A private window may be the reason.',
		'refusal.no-webgpu':
			'This browser can’t use the graphics card. Open the studio in a current Chrome, Edge or Safari.',
		'refusal.server-down':
			'The server doesn’t answer. Try again, or choose this browser in Settings.',
		'refusal.server-old': 'The server is too old for the studio. Choose this browser in Settings.',
		'refusal.server-no-model':
			'The server doesn’t have this model. Choose another one in Settings.',
		'refusal.no-sections': 'Add a section first.',
		'refusal.too-long': 'That is longer than can be made at once. Take fewer sections.',
		'refusal.nothing-to-sing':
			'There are no words and no tune to sing here. Write some lyrics first.',
		'refusal.nothing-to-play':
			'There are no chords and no notes to play here. Add some chords first.',
		'refusal.gone': 'What this was about is no longer in the song.',
		'refusal.no-sound': 'There is no sound to listen to.',

		// what went wrong
		'error.no-webgpu':
			'This browser can’t use the graphics card. Open the studio in a current Chrome, Edge or Safari.',
		'error.gpu-lost': 'The graphics card stopped working. It starts again when you try again.',
		'error.gpu-memory':
			'The graphics card ran out of memory. Close other tabs and programs that use it, or choose a smaller model in Settings.',
		'error.download':
			'The download stopped. What has arrived is kept: try again when you are online.',
		'error.download-refused':
			'A file the song needs can’t be had right now. What has arrived is kept: try again later.',
		'error.download-damaged':
			'A file arrived damaged and was thrown away. Try again to download it once more.',
		'error.server-down': 'The server doesn’t answer.',
		'error.server-busy': 'The server is still busy with another song of yours.',
		'error.server-full': 'The server has too many songs waiting. Try again in a while.',
		'error.server-lost': 'The server lost the song. It may have been restarted.',
		'error.server-no-model': 'The server doesn’t have this model.',
		'error.server-no-strong-tags':
			'This server is too old to give more of a tag. Set the tags to “As usual” and try again, or update the server.',
		'error.server-refused': 'The server can’t make this.',
		'error.ended-early':
			'The music stopped before the end of the section. Another try usually helps.',
		'error.no-notes':
			'No notes were heard in it. A single voice or instrument, close to the microphone, works best.',
		'error.storage-full':
			'There is no room left in the browser’s storage. Delete songs or takes you don’t need.',
		'error.no-storage':
			'This browser keeps no files for the page. The song is gone when you close it. A private window may be the reason.',
		'error.storage-failed': 'The browser’s storage didn’t answer. Try again.',
		'error.sound-missing': 'A sound this needs is no longer in the browser’s storage.',
		'error.project-gone': 'That song is no longer there.',
		'error.project-busy': 'The song is open in another tab. Close it there, then try again.',
		'error.read-only':
			'The song can’t be saved from here any more. Save a copy to keep your changes.',
		'error.not-audio': 'This browser can’t read that file as sound. WAV and MP3 always work.',
		'error.not-midi': 'That is not a MIDI file, or it is damaged.',
		'error.empty-midi': 'There are no notes in that MIDI file.',
		'error.too-many-notes': 'That MIDI file has more than 100,000 notes, too many for a song.',
		'error.not-a-project': 'That is not a song file of the studio.',
		'error.file-damaged': 'This song file is damaged or not complete. Copy or download it again.',
		'error.file-too-big': 'The file is too big.',
		// after the file's name
		'error.sound-too-long':
			'longer than 20 minutes, the most that can be brought in. Cut it into parts first.',
		'error.file-newer': 'The file was made with a later version of the studio. Reload the page.',
		'error.mic-denied':
			'The microphone is not allowed. Allow it for this page in the browser, then try again.',
		'error.mic-missing': 'No microphone was found. Plug one in, then try again.',
		'error.mic-busy': 'Another program is using the microphone. Close it, then try again.',
		'error.mic-unsupported':
			'This browser gives the page no microphone. It needs a secure address (https).',
		'error.mic-lost': 'The microphone was disconnected.',
		'error.nothing-recorded': 'Nothing was recorded: it was stopped before it began.',
		'error.no-sound': 'The browser didn’t let the sound start. Press play again.',
		'error.unknown': 'Something went wrong.',

		'way.retry': 'Try again',
		'way.settings': 'Open Settings',
		'way.free-space': 'Make room',
		'way.copy': 'Save a copy'
	},
	sv: {
		untitled: 'Namnlös',
		copyOf: '{name}, kopia',

		'edit.name': 'namn',
		'edit.style': 'stil',
		'edit.strength': 'styrka',
		'edit.tempo': 'tempo',
		'edit.meter': 'taktart',
		'edit.key': 'tonart',
		'edit.transpose': 'transponera låten',
		'edit.section.add': 'lägg till en del',
		'edit.section.copy': 'kopiera en del',
		'edit.section.move': 'flytta en del',
		'edit.section.remove': 'ta bort en del',
		'edit.section.back': 'ta tillbaka en del',
		'edit.section.bars': 'längd på en del',
		'edit.section.split': 'dela en del i två',
		'edit.section.kind': 'typ av del',
		'edit.section.strength': 'styrka för en del',
		'edit.lyrics': 'text',
		'edit.chords': 'ackord',
		'edit.tune': 'melodi',
		'edit.track.add': 'lägg till ett spår',
		'edit.track.remove': 'ta bort ett spår',
		'edit.track.move': 'flytta ett spår',
		'edit.track.name': 'namn på ett spår',
		'edit.track.on': 'vad som är inspelat på ett spår',
		'edit.track.style': 'stil för ett spår',
		'edit.level': 'nivå',
		'edit.pan': 'panorering',
		'edit.mute': 'tysta',
		'edit.solo': 'solo',
		'edit.mix': 'alla nivåer',
		'edit.clip.move': 'flytta ett klipp',
		'edit.clip.trim': 'korta ett klipp',
		'edit.clip.copy': 'kopiera ett klipp',
		'edit.clip.split': 'dela ett klipp',
		'edit.clip.remove': 'ta bort ett klipp',
		'edit.clip.gain': 'nivå på ett klipp',
		'edit.clip.fade': 'toning av ett klipp',
		'edit.take.choose': 'val av tagning',
		'edit.take.keep': 'märk en tagning',
		'edit.take.remove': 'ta bort en tagning',
		'edit.take.nudge': 'flytta en tagning i tid',
		'edit.take.fit': 'timing för en tagning',
		'edit.song.use': 'val av tagning',
		'edit.song.remove': 'ta bort en tagning av låten',
		'edit.notes': 'toner',
		'edit.instrument': 'instrument',
		'edit.record': 'användning av inspelningen',
		'edit.import': 'import',
		'edit.made.song': 'användning av en ny tagning',
		'edit.made.sections': 'användning av en ny tagning',
		'edit.made.stem': 'användning av en ny tagning',
		'edit.made.split': 'nya stems',
		'edit.made.notes': 'funna toner',
		'edit.made.measure': 'funnet tempo och tonart',

		'job.song': 'Hela låten',
		'job.sections': 'En del igen',
		'job.stem': 'En stem för sig',
		'job.split': 'Dela upp i stems',
		'job.notes': 'Hitta tonerna',
		'job.measure': 'Hitta tempo och tonart',

		'step.fetch': 'Laddar ner',
		'step.write': 'Skriver musiken',
		'step.paint': 'Gör ljudet',
		'step.align': 'Letar efter takten',
		'step.split': 'Delar upp i stems',
		'step.listen': 'Lyssnar',
		'step.save': 'Sparar',
		'doing.wait': 'Väntar på servern',
		'doing.download': 'Laddar ner',
		'doing.reconnect': 'Ingen anslutning, försöker igen',
		'doing.busy': 'Nedladdningssidan upptagen, försöker igen',
		'doing.load': 'Läser in',

		'notInPlace.no-song': 'Det finns ingen låt än att sätta tillbaka den i.',
		'notInPlace.whole': 'Det är hela låten.',
		'notInPlace.tempo': 'Låten gjordes i ett annat tempo.',
		'notInPlace.meter': 'Låten gjordes i en annan taktart.',
		'notInPlace.key': 'Låten gjordes i en annan tonart.',
		'notInPlace.too-short': 'Låten tar slut före den här delen.',
		'notInPlace.not-in-song': 'Delen bredvid är ny och finns inte i låten än.',
		'notInPlace.moved': 'Delarna bredvid har flyttats sedan låten gjordes.',
		'notInPlace.longer': 'Delen före är längre nu än i låten.',
		'notInPlace.other-model': 'Låten gjordes med en modell som inte kan köras här.',

		'stale.tempo': 'tempo',
		'stale.meter': 'taktart',
		'stale.key': 'tonart',
		'stale.style': 'stil',
		'stale.kind': 'typ av del',
		'stale.bars': 'längd',
		'stale.chords': 'ackord',
		'stale.melody': 'melodi',
		'stale.lyrics': 'text',
		'stale.unknown': 'något',

		'readOnly.busy': 'Låten är öppen i en annan flik. Här kan du bara titta och lyssna.',
		'readOnly.lost': 'En annan flik har tagit över låten. Här kan du bara titta och lyssna.',
		'readOnly.newer': 'Låten gjordes med en senare version av studion. Ladda om sidan.',
		'readOnly.gone': 'Låten togs bort i en annan flik.',
		'readOnly.closed': 'Ingen låt är öppen.',

		'refusal.opening': 'Låten håller på att öppnas.',
		'refusal.read-only': 'Låten kan inte ändras här.',
		'refusal.no-storage':
			'Webbläsaren sparar inga filer för sidan, så inget kan göras. Det kan bero på ett privat fönster.',
		'refusal.no-webgpu':
			'Webbläsaren kommer inte åt grafikkortet. Öppna studion i en aktuell Chrome, Edge eller Safari.',
		'refusal.server-down':
			'Servern svarar inte. Försök igen, eller välj den här webbläsaren i Inställningar.',
		'refusal.server-old':
			'Servern är för gammal för studion. Välj den här webbläsaren i Inställningar.',
		'refusal.server-no-model': 'Servern har inte den här modellen. Välj en annan i Inställningar.',
		'refusal.no-sections': 'Lägg till en del först.',
		'refusal.too-long': 'Det är längre än vad som kan göras på en gång. Ta färre delar.',
		'refusal.nothing-to-sing': 'Här finns varken ord eller melodi att sjunga. Skriv en text först.',
		'refusal.nothing-to-play':
			'Här finns varken ackord eller toner att spela. Lägg till ackord först.',
		'refusal.gone': 'Det som avsågs finns inte kvar i låten.',
		'refusal.no-sound': 'Det finns inget ljud att lyssna på.',

		'error.no-webgpu':
			'Webbläsaren kommer inte åt grafikkortet. Öppna studion i en aktuell Chrome, Edge eller Safari.',
		'error.gpu-lost': 'Grafikkortet slutade svara. Det startar igen när du försöker på nytt.',
		'error.gpu-memory':
			'Grafikkortets minne tog slut. Stäng andra flikar och program som använder det, eller välj en mindre modell i Inställningar.',
		'error.download':
			'Nedladdningen avbröts. Det som har kommit finns kvar: försök igen när du är uppkopplad.',
		'error.download-refused':
			'En fil som låten behöver går inte att hämta just nu. Det som har kommit är sparat: försök igen senare.',
		'error.download-damaged':
			'En fil kom fram skadad och är borttagen. Försök igen så laddas den ner på nytt.',
		'error.server-down': 'Servern svarar inte.',
		'error.server-busy': 'Servern håller fortfarande på med en annan låt åt dig.',
		'error.server-full': 'För många låtar väntar på servern. Försök igen om en stund.',
		'error.server-lost': 'Servern tappade bort låten. Den kan ha startats om.',
		'error.server-no-model': 'Servern har inte den här modellen.',
		'error.server-no-strong-tags':
			'Servern är för gammal för att ge mer av en tagg. Ställ taggarna på ”Som vanligt” och försök igen, eller uppdatera servern.',
		'error.server-refused': 'Servern kan inte göra det här.',
		'error.ended-early': 'Musiken tog slut före delens slut. Ett nytt försök brukar hjälpa.',
		'error.no-notes':
			'Inga toner hördes. Bäst går det med en ensam röst eller ett instrument nära mikrofonen.',
		'error.storage-full':
			'Webbläsarens lagring är full. Ta bort låtar eller tagningar du inte behöver.',
		'error.no-storage':
			'Webbläsaren sparar inga filer för sidan. Låten försvinner när du stänger den. Det kan bero på ett privat fönster.',
		'error.storage-failed': 'Webbläsarens lagring svarade inte. Försök igen.',
		'error.sound-missing': 'Ett ljud som behövs finns inte kvar i webbläsarens lagring.',
		'error.project-gone': 'Den låten finns inte kvar.',
		'error.project-busy': 'Låten är öppen i en annan flik. Stäng den där och försök igen.',
		'error.read-only':
			'Låten kan inte längre sparas härifrån. Spara en kopia för att behålla dina ändringar.',
		'error.not-audio': 'Webbläsaren kan inte läsa filen som ljud. WAV och MP3 fungerar alltid.',
		'error.not-midi': 'Det är ingen MIDI-fil, eller så är den skadad.',
		'error.empty-midi': 'Det finns inga toner i MIDI-filen.',
		'error.too-many-notes':
			'MIDI-filen har fler än 100 000 toner, och det är för många för en låt.',
		'error.not-a-project': 'Det är ingen låtfil från studion.',
		'error.file-damaged': 'Låtfilen är skadad eller inte hel. Kopiera eller ladda ner den igen.',
		'error.file-too-big': 'Filen är för stor.',
		'error.sound-too-long':
			'längre än 20 minuter, det mesta som kan tas in. Dela upp den i flera filer först.',
		'error.file-newer': 'Filen gjordes med en senare version av studion. Ladda om sidan.',
		'error.mic-denied':
			'Mikrofonen är inte tillåten. Tillåt den för sidan i webbläsaren och försök igen.',
		'error.mic-missing': 'Ingen mikrofon hittades. Anslut en och försök igen.',
		'error.mic-busy': 'Ett annat program använder mikrofonen. Stäng det och försök igen.',
		'error.mic-unsupported':
			'Webbläsaren ger inte sidan någon mikrofon. Det krävs en säker adress (https).',
		'error.mic-lost': 'Mikrofonen kopplades bort.',
		'error.nothing-recorded': 'Inget spelades in: det stoppades innan det började.',
		'error.no-sound': 'Webbläsaren lät inte ljudet starta. Tryck på spela igen.',
		'error.unknown': 'Något gick fel.',

		'way.retry': 'Försök igen',
		'way.settings': 'Öppna Inställningar',
		'way.free-space': 'Skapa utrymme',
		'way.copy': 'Spara en kopia'
	},
	uk: {
		untitled: 'Без назви',
		copyOf: '{name}, копія',

		'edit.name': 'назва',
		'edit.style': 'стиль',
		'edit.strength': 'сила',
		'edit.tempo': 'темп',
		'edit.meter': 'розмір',
		'edit.key': 'тональність',
		'edit.transpose': 'транспонування пісні',
		'edit.section.add': 'нова частина',
		'edit.section.copy': 'копія частини',
		'edit.section.move': 'переміщення частини',
		'edit.section.remove': 'видалення частини',
		'edit.section.back': 'повернення частини',
		'edit.section.bars': 'довжина частини',
		'edit.section.split': 'поділ частини',
		'edit.section.kind': 'вид частини',
		'edit.section.strength': 'сила для частини',
		'edit.lyrics': 'слова',
		'edit.chords': 'акорди',
		'edit.tune': 'мелодія',
		'edit.track.add': 'нова доріжка',
		'edit.track.remove': 'видалення доріжки',
		'edit.track.move': 'переміщення доріжки',
		'edit.track.name': 'назва доріжки',
		'edit.track.on': 'що записано на доріжці',
		'edit.track.style': 'стиль доріжки',
		'edit.level': 'рівень',
		'edit.pan': 'панорама',
		'edit.mute': 'вимкнення звуку',
		'edit.solo': 'соло',
		'edit.mix': 'усі рівні',
		'edit.clip.move': 'переміщення кліпу',
		'edit.clip.trim': 'обрізання кліпу',
		'edit.clip.copy': 'копія кліпу',
		'edit.clip.split': 'поділ кліпу',
		'edit.clip.remove': 'видалення кліпу',
		'edit.clip.gain': 'рівень кліпу',
		'edit.clip.fade': 'згасання кліпу',
		'edit.take.choose': 'вибір дубля',
		'edit.take.keep': 'позначка дубля',
		'edit.take.remove': 'видалення дубля',
		'edit.take.nudge': 'зсув дубля в часі',
		'edit.take.fit': 'ритм дубля',
		'edit.song.use': 'вибір дубля',
		'edit.song.remove': 'видалення дубля пісні',
		'edit.notes': 'ноти',
		'edit.instrument': 'інструмент',
		'edit.record': 'використання запису',
		'edit.import': 'імпорт',
		'edit.made.song': 'використання нового дубля',
		'edit.made.sections': 'використання нового дубля',
		'edit.made.stem': 'використання нового дубля',
		'edit.made.split': 'нові стеми',
		'edit.made.notes': 'знайдені ноти',
		'edit.made.measure': 'знайдені темп і тональність',

		'job.song': 'Уся пісня',
		'job.sections': 'Частина наново',
		'job.stem': 'Один стем окремо',
		'job.split': 'Поділ на стеми',
		'job.notes': 'Пошук нот',
		'job.measure': 'Пошук темпу й тональності',

		'step.fetch': 'Завантажує',
		'step.write': 'Пише музику',
		'step.paint': 'Створює звук',
		'step.align': 'Шукає долі',
		'step.split': 'Ділить на стеми',
		'step.listen': 'Слухає',
		'step.save': 'Зберігає',
		'doing.wait': 'Чекає на сервер',
		'doing.download': 'Завантажує',
		'doing.reconnect': 'Немає звʼязку, пробує ще раз',
		'doing.busy': 'Сайт із файлами перевантажений, пробує ще раз',
		'doing.load': 'Готує модель',

		'notInPlace.no-song': 'Ще немає пісні, у яку її можна повернути.',
		'notInPlace.whole': 'Це вся пісня.',
		'notInPlace.tempo': 'Пісню створено в іншому темпі.',
		'notInPlace.meter': 'Пісню створено в іншому розмірі.',
		'notInPlace.key': 'Пісню створено в іншій тональності.',
		'notInPlace.too-short': 'Пісня закінчується раніше за цю частину.',
		'notInPlace.not-in-song': 'Сусідня частина нова, у пісні її ще немає.',
		'notInPlace.moved': 'Сусідні частини перемістилися, відколи створено пісню.',
		'notInPlace.longer': 'Попередня частина тепер довша, ніж у пісні.',
		'notInPlace.other-model': 'Пісню створено моделлю, яка тут не працює.',

		'stale.tempo': 'темп',
		'stale.meter': 'розмір',
		'stale.key': 'тональність',
		'stale.style': 'стиль',
		'stale.kind': 'вид частини',
		'stale.bars': 'довжина',
		'stale.chords': 'акорди',
		'stale.melody': 'мелодія',
		'stale.lyrics': 'слова',
		'stale.unknown': 'щось',

		'readOnly.busy': 'Цю пісню відкрито в іншій вкладці. Тут її можна лише переглядати й слухати.',
		'readOnly.lost': 'Цю пісню перебрала інша вкладка. Тут її можна лише переглядати й слухати.',
		'readOnly.newer': 'Цю пісню створено в новішій версії студії. Перезавантажте сторінку.',
		'readOnly.gone': 'Цю пісню видалено в іншій вкладці.',
		'readOnly.closed': 'Жодної пісні не відкрито.',

		'refusal.opening': 'Пісня ще відкривається.',
		'refusal.read-only': 'Тут цю пісню не можна змінювати.',
		'refusal.no-storage':
			'Браузер не зберігає файлів для цієї сторінки, тож нічого не вийде створити. Можливо, це приватне вікно.',
		'refusal.no-webgpu':
			'Браузер не має доступу до відеокарти. Відкрийте студію в сучасному Chrome, Edge або Safari.',
		'refusal.server-down':
			'Сервер не відповідає. Спробуйте ще раз або виберіть цей браузер у Налаштуваннях.',
		'refusal.server-old': 'Сервер застарий для студії. Виберіть цей браузер у Налаштуваннях.',
		'refusal.server-no-model': 'На сервері немає цієї моделі. Виберіть іншу в Налаштуваннях.',
		'refusal.no-sections': 'Спершу додайте частину.',
		'refusal.too-long': 'Це довше, ніж можна створити за раз. Візьміть менше частин.',
		'refusal.nothing-to-sing': 'Тут немає ні слів, ні мелодії для співу. Спершу напишіть слова.',
		'refusal.nothing-to-play': 'Тут немає ні акордів, ні нот. Спершу додайте акорди.',
		'refusal.gone': 'Того, про що йшлося, у пісні вже немає.',
		'refusal.no-sound': 'Тут немає звуку, щоб слухати.',

		'error.no-webgpu':
			'Браузер не має доступу до відеокарти. Відкрийте студію в сучасному Chrome, Edge або Safari.',
		'error.gpu-lost':
			'Відеокарта перестала відповідати. Вона запуститься знову з наступною спробою.',
		'error.gpu-memory':
			'Відеокарті забракло памʼяті. Закрийте інші вкладки й програми, що її використовують, або виберіть меншу модель у Налаштуваннях.',
		'error.download':
			'Завантаження перервалося. Уже завантажене збережено: спробуйте ще раз, коли буде звʼязок.',
		'error.download-refused':
			'Один із потрібних пісні файлів зараз недоступний. Уже завантажене збережено: спробуйте пізніше.',
		'error.download-damaged':
			'Один файл надійшов пошкодженим, тому його видалено. Спробуйте ще раз, і він завантажиться наново.',
		'error.server-down': 'Сервер не відповідає.',
		'error.server-busy': 'Сервер ще працює над іншою вашою піснею.',
		'error.server-full': 'На сервері забагато пісень у черзі. Спробуйте трохи згодом.',
		'error.server-lost': 'Сервер загубив пісню. Можливо, його перезапустили.',
		'error.server-no-model': 'На сервері немає цієї моделі.',
		'error.server-no-strong-tags':
			'Сервер застарий, щоб підсилювати теги. Поверніть теги на «Як звичайно» і спробуйте ще раз або оновіть сервер.',
		'error.server-refused': 'Сервер не може цього створити.',
		'error.ended-early': 'Музика скінчилася раніше за частину. Зазвичай допомагає ще одна спроба.',
		'error.no-notes':
			'Нот не почуто. Найкраще виходить з одним голосом або інструментом близько до мікрофона.',
		'error.storage-full':
			'У сховищі браузера немає місця. Видаліть пісні або дублі, які вам не потрібні.',
		'error.no-storage':
			'Браузер не зберігає файлів для цієї сторінки. Коли її закрити, пісня зникне. Можливо, це приватне вікно.',
		'error.storage-failed': 'Сховище браузера не відповіло. Спробуйте ще раз.',
		'error.sound-missing': 'Потрібного звуку вже немає у сховищі браузера.',
		'error.project-gone': 'Цієї пісні вже немає.',
		'error.project-busy': 'Пісню відкрито в іншій вкладці. Закрийте її там і спробуйте ще раз.',
		'error.read-only': 'Звідси пісню вже не можна зберегти. Збережіть копію, щоб не втратити змін.',
		'error.not-audio': 'Браузер не може прочитати цей файл як звук. WAV і MP3 працюють завжди.',
		'error.not-midi': 'Це не MIDI-файл, або він пошкоджений.',
		'error.empty-midi': 'У цьому MIDI-файлі немає нот.',
		'error.too-many-notes': 'У цьому MIDI-файлі понад 100 000 нот — забагато для пісні.',
		'error.not-a-project': 'Це не файл пісні зі студії.',
		'error.file-damaged':
			'Файл пісні пошкоджений або неповний. Скопіюйте чи завантажте його ще раз.',
		'error.file-too-big': 'Файл завеликий.',
		'error.sound-too-long':
			'довший за 20 хвилин, а довші файли додати не можна. Спершу розріжте його на частини.',
		'error.file-newer': 'Файл створено в новішій версії студії. Перезавантажте сторінку.',
		'error.mic-denied':
			'Доступ до мікрофона заборонено. Дозвольте його для цієї сторінки в браузері й спробуйте ще раз.',
		'error.mic-missing': 'Мікрофона не знайдено. Підʼєднайте його й спробуйте ще раз.',
		'error.mic-busy': 'Мікрофон використовує інша програма. Закрийте її й спробуйте ще раз.',
		'error.mic-unsupported': 'Браузер не дає сторінці мікрофона. Потрібна захищена адреса (https).',
		'error.mic-lost': 'Мікрофон відʼєднано.',
		'error.nothing-recorded': 'Нічого не записано: запис зупинено ще до початку.',
		'error.no-sound': 'Браузер не дозволив увімкнути звук. Натисніть «Грати» ще раз.',
		'error.unknown': 'Щось пішло не так.',

		'way.retry': 'Спробувати ще раз',
		'way.settings': 'Відкрити Налаштування',
		'way.free-space': 'Звільнити місце',
		'way.copy': 'Зберегти копію'
	}
});

/** Every code has its text: a new one without is a type error here. */
type Codes =
	| `edit.${EditLabel}`
	| `job.${JobKind}`
	| `step.${StepId}`
	| `doing.${Exclude<Doing, 'work'>}`
	| `notInPlace.${NotInPlace['code']}`
	| `stale.${StaleReason}`
	| `readOnly.${ReadOnlyReason}`
	| `refusal.${Refusal}`
	| `error.${ErrorCode}`
	| `way.${WayOut}`;

const say = (code: Codes): string => stateTexts.t(code);

/** What a step in the history was, for "Undo: …"; a label of a tab's own as it is. */
export function labelText(label: string): string {
	const key = `edit.${label}`;
	return stateTexts.has(key) ? say(key as Codes) : label;
}
export const jobText = (kind: JobKind): string => say(`job.${kind}`);
/** What a job does now: "Downloading", "Writing the music". */
export const stepText = (step: { id: StepId; doing: Doing }): string =>
	step.doing === 'work' ? say(`step.${step.id}`) : say(`doing.${step.doing}`);
export const notInPlaceText = (problem: NotInPlace): string => say(`notInPlace.${problem.code}`);
export const staleText = (reason: StaleReason): string => say(`stale.${reason}`);
export const readOnlyText = (reason: ReadOnlyReason): string => say(`readOnly.${reason}`);
export const refusalText = (refusal: Refusal): string => say(`refusal.${refusal}`);
/** With the file it is about in front, if it is about one. */
export const errorText = ({ code, about }: Pick<StudioError, 'code' | 'about'>): string =>
	(about ? `${about}: ` : '') + say(`error.${code}`);
export const wayText = (way: WayOut): string => say(`way.${way}`);
