// Texts of the popover that moves a take in time, in the Stems and the Record tab.

import { defineTexts } from './index';

export const timingTexts = defineTexts({
	en: {
		'timing.title': 'Timing',
		'timing.of': 'Timing of {take}',
		'timing.note':
			'{ms} ms of delay are taken out of this take. If it drags, move it earlier; if it rushes, later.',
		'timing.noteFile': 'Move it earlier or later until it sits on the beat.',
		'timing.earlier': 'Earlier',
		'timing.later': 'Later',
		'timing.earlierBy': '{ms} ms earlier',
		'timing.laterBy': '{ms} ms later',
		'timing.listen': 'Listen in the song',
		'timing.unmoved': 'Listen while you move it',
		'timing.movedEarlier': 'Moved {ms} ms earlier',
		'timing.movedLater': 'Moved {ms} ms later',
		'timing.useForAll': 'Use this delay for the next takes',
		'timing.song':
			'Move it earlier or later until it sits on the beat. Everything the studio played in this take moves along.',
		'timing.speed': 'In time at first and not at the end?',
		'timing.slower': 'Slower',
		'timing.faster': 'Faster',
		'timing.slowerBy': '{percent} % slower',
		'timing.fasterBy': '{percent} % faster',
		'timing.ms': 'Milliseconds'
	},
	sv: {
		'timing.title': 'Timing',
		'timing.of': 'Timing för {take}',
		'timing.note':
			'{ms} ms fördröjning är borträknad från tagningen. Släpar den, flytta den tidigare; rusar den, senare.',
		'timing.noteFile': 'Flytta den tidigare eller senare tills den ligger i takt.',
		'timing.earlier': 'Tidigare',
		'timing.later': 'Senare',
		'timing.earlierBy': '{ms} ms tidigare',
		'timing.laterBy': '{ms} ms senare',
		'timing.listen': 'Lyssna i låten',
		'timing.unmoved': 'Lyssna medan du flyttar den',
		'timing.movedEarlier': 'Flyttad {ms} ms tidigare',
		'timing.movedLater': 'Flyttad {ms} ms senare',
		'timing.useForAll': 'Använd fördröjningen för nästa tagningar',
		'timing.song':
			'Flytta den tidigare eller senare tills den ligger i takt. Allt som studion spelade i tagningen följer med.',
		'timing.speed': 'I takt i början men inte på slutet?',
		'timing.slower': 'Långsammare',
		'timing.faster': 'Snabbare',
		'timing.slowerBy': '{percent} % långsammare',
		'timing.fasterBy': '{percent} % snabbare',
		'timing.ms': 'Millisekunder'
	},
	uk: {
		'timing.title': 'Ритм',
		'timing.of': 'Ритм: {take}',
		'timing.note':
			'Від цього дубля віднято {ms} мс затримки. Якщо він тягнеться, зсуньте раніше; якщо поспішає, пізніше.',
		'timing.noteFile': 'Зсувайте раніше або пізніше, доки не ляже в долю.',
		'timing.earlier': 'Раніше',
		'timing.later': 'Пізніше',
		'timing.earlierBy': 'На {ms} мс раніше',
		'timing.laterBy': 'На {ms} мс пізніше',
		'timing.listen': 'Послухати в пісні',
		'timing.unmoved': 'Слухайте й зсувайте',
		'timing.movedEarlier': 'Зсунуто на {ms} мс раніше',
		'timing.movedLater': 'Зсунуто на {ms} мс пізніше',
		'timing.useForAll': 'Така сама затримка для наступних дублів',
		'timing.song':
			'Зсувайте раніше або пізніше, доки не ляже в долю. Усе, що студія зіграла в цьому дублі, рухається разом.',
		'timing.speed': 'Спочатку в такт, а наприкінці ні?',
		'timing.slower': 'Повільніше',
		'timing.faster': 'Швидше',
		'timing.slowerBy': 'На {percent} % повільніше',
		'timing.fasterBy': 'На {percent} % швидше',
		'timing.ms': 'Мілісекунди'
	}
});
