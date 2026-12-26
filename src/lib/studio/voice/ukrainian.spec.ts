import { describe, expect, it } from 'vitest';
import { countLine } from '../lyrics/syllables';
import { wordsOf } from './plan';
import { StressBook } from './stress-book';
import { packBook } from './stress-book.fixture';
import { SPACE } from './types';
import { byEnding, readUkrainian } from './ukrainian';

/** Each with "+" before its stressed vowel, and how it is said: set by hand. */
const WORDS = `
л+істо lʲˈistɔ · м+ова mˈɔʋɑ · кн+ига knˈɪɦɑ · с+ила sˈɪlɑ · +обрій ˈɔbrʲij · ґ+анок ɡˈɑnɔk · с+ум sˈum
вод+а wɔdˈɑ · в+ухо wˈuxɔ · в+ітер ʋʲˈitɛr · вес+ела ʋɛsˈɛlɑ · люб+ов lʲubˈɔu̯ · вовк+и wɔu̯kˈɪ
пр+авда prˈɑu̯dɑ · спів+ав sʲpʲiʋˈɑu̯ · вд+ома wdˈɔmɑ · вч+ора ʍt͡ʃˈɔrɑ · вп+асти ʍpˈɑstɪ
твог+о twɔɦˈɔ · св+ій sʲʋʲˈij · двор+и dwɔrˈɪ · дв+ері dʋˈɛrʲi · вв+ечері wʋˈɛt͡ʃɛrʲi
+яблуко jˈɑblukɔ · +юність jˈunʲisʲtʲ · мо+я mɔjˈɑ · спів+ає sʲpʲiʋˈɑjɛ · +їжа jˈiʒɑ · п+оїзд pˈɔjizd
земл+я zɛmlʲˈɑ · н+ебо nˈɛbɔ · ню+анс nʲuˈɑns · с+инє sˈɪnʲɛ · сь+омий sʲˈɔmɪj · нь+ого nʲˈɔɦɔ
льон+у lʲɔnˈu · бульй+он bulʲjˈɔn · й+олка jˈɔlkɑ · мільй+он mʲilʲjˈɔn · мар'+яна mɑrjˈɑnɑ
м'+ята mjˈɑtɑ · п'+ятий pjˈɑtɪj · з'+їзди zjˈizdɪ · об'+єкт ɔbjˈɛkt · подв+ір'я pɔdʋʲˈirjɑ
св+ято sʲʋʲˈɑtɔ · цв+яхи t͡sʲʋʲˈɑxɪ · бюр+о bʲurˈɔ
щок+а ʃt͡ʃɔkˈɑ · щ+астя ʃt͡ʃˈɑsʲtʲɑ · щіл+ина ʃʲt͡ʃʲilˈɪnɑ · борщ+у bɔrʃt͡ʃˈu
дзв+онять d͡zwˈɔnʲɑtʲ · дз+еркало d͡zˈɛrkɑlɔ · джерел+о d͡ʒɛrɛlˈɔ · бджол+а bd͡ʒɔlˈɑ · ґ+удзик ɡˈud͡zɪk
підж+ак pʲid͡ʒˈɑk · підз+емний pʲid͡zzˈɛmnɪj · надзвич+айний nɑd͡zzʋɪt͡ʃˈɑjnɪj · віджив+ати ʋʲid͡ʒʒɪʋˈɑtɪ
пр+осьба prˈɔzʲbɑ · боротьб+а bɔrɔdʲbˈɑ · вокз+ал wɔɡzˈɑl · футб+ол fudbˈɔl · лічб+а lʲid͡ʒbˈɑ
якб+и jɑɡbˈɪ · вел+икдень ʋɛlˈɪɡdɛnʲ
кн+ижка knˈɪʒkɑ · садк+и sɑdkˈɪ · д+уб dˈub · розказ+ати rɔzkɑzˈɑtɪ · зціл+ити sʲt͡sʲilˈɪtɪ · зсун+ути sːunˈutɪ
л+егко lˈɛxkɔ · в+огкий wˈɔxkɪj · н+ігті nʲˈixtʲi · к+ігтик kʲˈixtɪk · б+ігти bʲˈiɦtɪ · лягт+и lʲɑɦtˈɪ
п+існя pʲˈisʲnʲɑ · сьог+одні sʲɔɦˈɔdʲnʲi · р+адість rˈɑdʲisʲtʲ · кінц+я kʲinʲt͡sʲˈɑ · св+ітло sʲʋʲˈitlɔ
зв+ір zʲʋʲˈir · сл+ід sʲlʲˈid · ст+ежка stˈɛʒkɑ
житт+я ʒɪtʲːˈɑ · кох+ання kɔxˈɑnʲːɑ · обл+иччя ɔblˈɪt͡ʃʲːɑ · зат+ишшя zɑtˈɪʃʲːɑ · віддат+и ʋʲidːɑtˈɪ
ос+інній ɔsʲˈinʲːij
смі+ється sʲmʲijˈɛt͡sʲːɑ · усміхн+ешся usʲmʲixnˈɛsʲːɑ · нес+еться nɛsˈɛt͡sʲːɑ · зр+ізся zrʲˈizʲsʲɑ
д+ошці dˈɔsʲt͡sʲi · кн+ижці knˈɪzʲt͡sʲi · р+ічці rʲˈit͡sʲːi · т+ітці tʲˈit͡sʲːi · отц+я ɔt͡sʲːˈɑ
зш+ити ʃːˈɪtɪ · зчеп+ити ʃt͡ʃɛpˈɪtɪ · безш+умно bɛʒʃˈumnɔ · розж+овує rɔʒːˈɔwujɛ · прин+ісши prɪnʲˈiʃːɪ
шв+идше ʃʋˈɪd͡ʒʃɛ · квітч+ати kʋʲit͡ʃːˈɑtɪ · в+ідчай ʋʲˈid͡ʒt͡ʃɑj · в+ідсіч ʋʲˈid͡zʲsʲit͡ʃ
шістн+адцять ʃʲisnˈɑt͡sʲːɑtʲ · шістс+от ʃʲisːˈɔt · шістдес+ят ʃʲizdɛsʲˈɑt · студ+ентський studˈɛnʲsʲkɪj
аг+ентство ɑɦˈɛnstwɔ · бр+атство brˈɑt͡stwɔ · бр+атський brˈɑt͡sʲkɪj · міськ+ий mʲisʲkˈɪj · л+юдство lʲˈud͡zstwɔ`
	.trim()
	.split(/\n| · /)
	.map((pair) => pair.split(' ') as [string, string]);

/** What the other lines here need; two "+" are two ways to say it. */
const OTHERS = `мен+е слов+о сл+ова з+орі верб+а В+ерба п+ом+илка мандр+івка вогн+ики телеф+он м+аю
	од+ин одн+а одн+е т+исяча т+исячі т+исяч дв+адцять чот+ири дев'ятс+от дев'ян+осто п+ершому п+ерша
	дев'ян+ості двохт+исячних вісімдес+ят дол+арів відс+отків кілом+етрів р+оці с+ерце к+ома в+ечір`;
const book = new StressBook(packBook([...WORDS.map(([w]) => w), ...OTHERS.split(/\s+/)]));

/** Words as they are said, with what stands between them. */
const said = (line: string) =>
	readUkrainian(line, book)
		.map(({ sign, stress }) => (sign === SPACE ? ' ' : (stress ? 'ˈ' : '') + sign))
		.join('');

describe('readUkrainian', () => {
	it('says words as they are said', () => {
		expect(WORDS.length).toBeGreaterThanOrEqual(100);
		const wrong = WORDS.map(([w, right]) => ({
			w,
			right,
			heard: said(w.replace('+', '')).slice(0, -1)
		})).filter(({ right, heard }) => heard !== right);
		expect(wrong).toEqual([]);
	});

	it.each([
		// marks are rests, and a line without one is given its end
		['Мова, сила — вода!', 'mˈɔʋɑ,sˈɪlɑ—wɔdˈɑ!'],
		['Мова,', 'mˈɔʋɑ.'],
		// "в" and "з" are said with the word they stand before, and change with it
		['в небо', 'wnˈɛbɔ.'],
		['в поїзд', 'ʍpˈɔjizd.'],
		['з вода', 'zwɔdˈɑ.'],
		['з піджак', 'sʲpʲid͡ʒˈɑk.'],
		['з шістсот', 'ʃʲʃʲisːˈɔt.'],
		['з, вода', 'z,wɔdˈɑ.'],
		// and "й" with the one before
		['моя й мова', 'mɔjˈɑj mˈɔʋɑ.'],
		// small words are light, unless they are sung
		['на небо', 'nɑ nˈɛbɔ.'],
		['на-на-на', 'nˈɑ nˈɑ nˈɑ.'],
		// a vowel held is no other word; what is hummed can be held
		['Любооов', 'lʲubˈɔu̯.'],
		['Ммм', 'ˈmː.'],
		// letters by their names, and a word shouted
		['ДНК', 'dɛɛnkˈɑ.'],
		['США', 'sɛʃɛˈɑ.'],
		['ПІСНЯ МОЯ', 'pʲˈisʲnʲɑ mɔjˈɑ.'],
		// a Latin i in a Ukrainian word, another apostrophe, an й in two pieces
		['лiсто', 'lʲˈistɔ.'],
		['мʼята м’ята', 'mjˈɑtɑ mjˈɑtɑ.'],
		['мій'.normalize('NFD'), 'mʲˈij.'],
		['baby', 'bˈɑbʲi.']
	])('%s', (line, right) => expect(said(line)).toBe(right));

	it.each([
		// what is written wins
		['за́мок, замо́к', 'zˈɑmɔk,zɑmˈɔk.'],
		['вода́ во́да', 'wɔdˈɑ wˈɔdɑ.'],
		['ВО́ДА', 'wˈɔdɑ.'],
		// the later of two
		['помилка', 'pɔmˈɪlkɑ.'],
		// a preposition draws it back
		['мене, до мене', 'mɛnˈɛ,dɔ mˈɛnɛ.'],
		// many, and of one
		['слова, без слова', 'slɔʋˈɑ,bɛz slˈɔʋɑ.'],
		['зорі, моєї зорі', 'zˈɔrʲi,mɔjˈɛji zɔrʲˈi.'],
		['в гори, на зорі', 'wɦˈɔrɪ,nɑ zɔrʲˈi.'],
		// a name is a name, but not because a line begins with it
		['Верба', 'ʋɛrbˈɑ.'],
		['моя Верба', 'mɔjˈɑ ʋˈɛrbɑ.']
	])('stress: %s', (line, right) => expect(said(line)).toBe(right));

	it.each([
		// it ends in a word that is known
		['кібермандрівка', 'kʲibɛrmɑndrʲˈiu̯kɑ.'],
		// it begins like one
		['вогниками', 'wɔɦnˈɪkɑmɪ.'],
		['телефонував', 'tɛlɛfˈɔnuʋɑu̯.'],
		// "маюся" is "маю"
		['маюся', 'mˈɑjusʲɑ.'],
		['гуп', 'ɦˈup.']
	])('unknown: %s', (line, right) => expect(said(line)).toBe(right));

	it('stresses what is like nothing it knows on the last vowel before its ending', () => {
		const stressed = (word: string) => {
			const vowels = [...word].flatMap((c, i) => (/[аеєиіїоуюя]/.test(c) ? [i + 1] : []));
			const at = byEnding(word, vowels);
			return `${word.slice(0, at)}\u0301${word.slice(at)}`;
		};
		const words = 'мріяння малювати телефон мелодія зозулею балакали гойдалась ого аж';
		expect(words.split(' ').slice(0, 7).map(stressed).join(' ')).toBe(
			'мрія́ння малюва́ти телефо́н мело́дія зозу́лею балака́ли гойда́лась'
		);
	});

	it.each([
		['1', 'ɔdˈɪn.'],
		['1 мова', 'ɔdnˈɑ mˈɔʋɑ.'],
		['1 серце', 'ɔdnˈɛ sˈɛrt͡sɛ.'],
		['2 піджак', 'dʋˈɑ pʲid͡ʒˈɑk.'],
		['2 книги', /^dʋʲˈi /],
		['24', 'dʋˈɑt͡sʲːɑtʲ t͡ʃɔtˈɪrɪ.'],
		['1989', "тисяча дев'ятсот вісімдесят дев'ять"],
		['2 000', 'дві тисячі'],
		['5000', "п'ять тисяч"],
		['у 1991 році', "у тисяча дев'ятсот дев'яносто першому році"],
		['90-ті', "дев'яності"],
		['1-ша', 'перша'],
		['2000-х', 'двохтисячних'],
		['$20', 'двадцять доларів'],
		['24%', 'двадцять чотири відсотки'],
		['5 км', "п'ять км"],
		['5км', "п'ять кілометрів"],
		['5:24', "п'ять двадцять чотири"],
		['1,5', "один кома п'ять"],
		['007', 'нуль нуль сім']
	])('figures: %s', (line, right) => {
		if (right instanceof RegExp) expect(said(line)).toMatch(right);
		else expect(said(line)).toBe(/[а-я]/.test(right) ? said(right) : right);
	});

	it('tells where the word of each sound is written', () => {
		const line = "Я й ти: 24 рок-н-роли в п'ятий вечір";
		const words = countLine(line, 'uk').words.map((w) => ({
			from: w.start,
			to: w.end,
			syllables: w.syllables
		}));
		const sounds = readUkrainian(line, book);
		const wordOf = wordsOf(
			sounds.map((s) => ({ ...s, from: 0, to: 0 })),
			words
		);
		const vowels = words.map((_, w) => sounds.filter((s, i) => s.vowel && wordOf[i] === w).length);
		// as many to hold as the tune has notes for
		expect(vowels).toEqual(words.map((w) => w.syllables));
		const at = new Set(sounds.map((s) => s.at).filter((n) => n >= 0));
		expect([...at].map((n) => line.slice(n).match(/^[\p{L}'\d]+/u)?.[0])).toEqual([
			'Я',
			'й',
			'ти',
			'24',
			'рок',
			'н',
			'роли',
			'в',
			"п'ятий",
			'вечір'
		]);
	});

	it('has nothing to say where there is no word', () => {
		for (const line of ['', '   ', '...', '— !']) expect(readUkrainian(line, book)).toEqual([]);
	});
});

describe('StressBook', () => {
	it('finds every word, in whatever block, and no other', () => {
		for (const size of [1, 3, 100]) {
			const small = new StressBook(
				packBook(['об+ід', 'о', 'р+уки', 'рук+ами', "м'+ята", 'Б+ерн'], size)
			);
			expect(['обід', 'о', 'руки', 'руками', "м'ята", 'Берн'].map((w) => small.find(w))).toEqual([
				[3],
				[],
				[2],
				[4],
				[3],
				[]
			]);
			expect(['а', 'обі', 'обідом', 'рука', 'яма', 'берн'].map((w) => small.find(w))).toEqual(
				Array(6).fill(null)
			);
			// "рукав" stands between the two, and has more of "руками"
			expect(small.like('рукав')).toEqual({ shared: 4, stress: [4] });
		}
	});
	it('refuses another file', () => {
		expect(() => new StressBook(new Uint8Array(100))).toThrow('stress dictionary');
	});
});
