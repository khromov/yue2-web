// How many syllables an English word is sung with. English spelling only hints at it, so the rules
// (vowel groups, the silent e, endings, vowels that part) are helped by a list of words they get
// wrong. Where a word has two readings, the one singers use counts: "every" 2, "fire" 1.

/** Words the rules miss, by their syllables. Endings (-s, -d, -ing, -ly ...) are taken off first. */
const IRREGULAR: Record<number, string> = {
	1: `aches aisle george isle ma'am p'raps pier prayer priest psyched s'pose tier whoa whoah woah
		y'all zeus`,
	2: `acne argue billiard bloodshed brilliant business cafe canyon cashier cd chelsea
		chile chloe chocolate circe cliche cocoa colonel crooked dante daphne deathbed
		diamond different dj dolce dukedom evening every flatbed forest forestall forte freer frontier genius
		glacier guinea hereby hundred interest jagged jeopard jesse jose kindred latte
		leonard leopard louis louise lukewarm maybe mc michael naive naked nike ninety
		nuance ok phoebe posse premier psyche rachael ragged rugged sacred safety savior
		saviour seance segue siobhan soldier thereby therefore tv vacuum valiant wednesday
		whereas whereby wherefore wicked william woodshed wretched zoe`,
	3: `adobe anime atheist australia australian azalea behavior behaviour beloved beyonce
		brazilian brigadier cavalier caveat cereal chandelier civilian coyote deity element
		eloise facetious familiar fiesta finale financier forester forestry forever hawaii heroine infrared
		interesting italian jeopardy jesuit karate koala lacerate laureate lineage linear
		machete newlywed nuclear oasis overseas parliament peculiar recipe requiem reunion
		riverbed sesame sierra siesta silhouette simile soloist suicide tamale tapestry
		tenement undersea unusual vegetable vehement vienna vinegar virginia watershed
		whoever zimbabwe`,
	4: `abalone anemone aphrodite apostrophe applique ariadne california calliope caribbean
		catastrophe communique dandelion diabetes epitome european eurydice facsimile
		guacamole hermione hyperbole kamikaze karaoke minestrone nevertheless penelope
		persephone riviera ukulele vigilante yosemite`,
	5: `extraordinary louisiana`
};

const EXCEPTIONS = new Map<string, number>();
for (const [n, words] of Object.entries(IRREGULAR))
	for (const w of words.split(/\s+/)) EXCEPTIONS.set(w, Number(n));

/** Words ending in a silent e that begin others: "lifetime" is life + time, not li-fe-time. */
const FIRST_PARTS = new Set(
	`apple bare base battle blue bone bottle brake breeze bride bridge cable cake candle care
	case castle cause cave change cheese circle come core cradle dance dare date dove drive dye
	edge eye face fare fine fire five flame force fore frame freeze game gate gentle give glove
	goose grape grave grease grove guide hare hide hole home horse hose house ice joke juice
	jungle knife lace lake large lattice lease life like lime line little live lone love make
	middle mile mine more mouse name needle nine noise nose note nurse office one page pale
	paste peace phone piece pine pipe place plate pole police praise pride purple race rattle
	rhine rice ride ridge rope rose rouge rule safe sage sale sales sauce scape scare score
	shade shake shape share shire shoe shore side single size skate slate smoke snake some
	source space spade spare spice spoke square stage stake state stone store stove strike style
	take tape these tide time tire toe tongue trade treble tribe tripe true tune turtle twelve
	twine type vine voice wake ware waste wave were whale white whole wide wife wine wipe wire
	wise`.split(/\s+/)
);

const hasVowel = (s: string) => /[aeiouy]/.test(s);

/** What a word that a first part was taken from may go on with: "tim-er" is no time + r. */
const SECOND_PART =
	/^(?:[^aeiour]?[aeiouy]|r[aeiouy]|b[lr]|c[hlr]|dr|f[lr]|g[hlr]|kn|p[hlr]|qu|s[chklmnptw]|t[hrw]|w[hr])/;
const SHORT_SECOND = new Set(['up', 'in', 'on', 'of', 'at', 'to', 'by']);
/** Could begin a word but are none, so the first part is none either: hid-eous, on-erous, ta-pering. */
const NO_SECOND = /^(?:r?ous(?:ly|ness)?|ries|rings?|ners?|ia.*)$/;

/** Whether what is left of a word after its first part is a word that can follow it. */
const canFollow = (rest: string) =>
	hasVowel(rest) &&
	(SHORT_SECOND.has(rest) || (rest.length > 2 && !NO_SECOND.test(rest) && SECOND_PART.test(rest)));

/** Vowel letters side by side that are sung apart: a dot goes between them. */
function partVowels(w: string): string {
	return (
		w
			// Consonants written with vowel letters: yes, beyond; quick; guess, league
			.replace(/^y(?=[aeiou])/, 'j')
			.replace(/([aeiou])y(?=[aeiou])/g, '$1j')
			.replace(/y(?=ard|ear|iel)/g, 'j')
			.replace(/wy(?=e)/g, 'wj')
			.replace(/qu(?=[aeiouy]|$)/g, 'q')
			.replace(/gu(?=[eiy]|$)/g, 'g')
			.replace(/^fluo/, 'flo')
			// na-tion, spe-cial, gor-geous, mil-lion, un-ion, sol-dier: one vowel sound, not two
			.replace(/^sci(?=e)/, 'sci.')
			.replace(/([cstx]|sh|ch)i(?=on|ous|a(?:l(?!ity)|bl|n(?!o))|en[ct])/g, '$1')
			.replace(/gi(?=on|ous|ans?$|um)|(?<=[a-z]{2})gi(?=as?$)|ge(?=o[inru]|an)/g, 'g')
			.replace(/([cst])ia$/, '$1a')
			.replace(/che(?=on)/g, 'ch')
			.replace(/(?:ll|[aeiou]l|n)i(?=on)|ni(?=ors?$)/g, (m) => m.slice(0, -1))
			.replace(/rriag/g, 'rrag')
			.replace(/hte(?=ous)/g, 'ht')
			.replace(/peopl/g, 'pepl')
			// ra-di-o, gi-ant, sta-di-um; sci-ence, qui-et; hap-pi-er
			.replace(/i(?=[aou])/g, 'i.')
			.replace(/i(?=e(?:t|n[ct]|r$|rs$|st$))/g, 'i.')
			.replace(/y(?=[aio]|e.)/g, 'y.')
			// vid-e-o, mu-se-um, cre-ate, the-ater, re-act, sub-ter-ra-ne-an
			.replace(/e(?=o|ums?$|us$|and|isms?$|ates?$|ation)/g, 'e.')
			.replace(/^((?:re|pro)?cre)(?=at(?!ur))/, '$1.')
			.replace(
				/^((?:over)?re)(?=a(?:c[tq]|d[jm]|ff|li[gtsz]|na|pp|rm|rr|ss|tt|ut|wa)|uni|i(?:mb|mp|n[cftv]|nst|t))/,
				'$1.'
			)
			.replace(/^((?:amphi)?the)(?=at)/, '$1.')
			.replace(/(an|gr|th|[ao]r)e(?=ans?$|al(?:ly)?$)/g, '$1e.')
			.replace(/([^cg])e(?=abl|abil)/g, '$1e.')
			// po-em, he-ro-ic, bo-a, cha-os, mo-sa-ic, Is-ra-el
			.replace(/^co(?=e[dfnqrx]|incid|insu|al(?:es|it)|au|ag|axi|opera|ord)|^zo(?=ol)/, '$&.')
			.replace(/o(?=e[lmt]|ers?$|ah?$|abl|act|is(?:m|ti))/g, 'o.')
			.replace(/([^o])o(?=eys?$)/, '$1o.')
			.replace(/a(?=o|el)/g, 'a.')
			// usu-al, cru-el, flu-id, in-tu-i-tion, du-o
			.replace(
				/([^aeiougq])u(?=al|at|ar[iy]|a$|e(?:e|l|n[ct]|r|st|tt?)|i(?:d|n|s[hmt]|ty|ti|ton|tous)|o(?![jy])|ums?$)/g,
				'$1u.'
			)
	);
}

/** Vowel sounds in a stretch of letters, the endings already dealt with. */
function vowelSounds(w: string): number {
	return partVowels(w).match(/[aeiouy]+/g)?.length ?? 0;
}

/** A consonant and l that make a syllable of their own once the e is off: ta-bl(e), trou-bl(ed). */
const SYLLABIC_L = /[bcdfgkpstz]l$/;

/** By the rules alone; exported for the tests of the rules. */
export function byRule(w: string): number {
	if (w.length === 1) return w === 'w' ? 3 : 1;
	if (!hasVowel(w)) return 0;

	// he-ro-ic, mo-sa-ic, i-de-a: before the silent e goes, for voic(e) and eas(e) are one
	w = w
		.replace(/([^aeiou][oa])(?=ic(?:s?$|al))/, '$1.')
		.replace(/([aeiou].*[^aeiou]e)(?=as?$)/, '$1.');
	// tongue, unique: the ending is silent, all of it
	w = w.replace(/([gq])ue(?=[sd]?$)/, '$1');

	const ing = /^(.+)ings?$/.exec(w);
	if (ing && hasVowel(ing[1])) return stem(ing[1]) + 1;

	// ba-si-cal-ly is sung ba-sic-ly
	if (/ically$/.test(w)) return byRule(w.slice(0, -4)) + 1;

	const suffix =
		/^(.+[^aeiou]e)(ly|less|lessly|lessness|ness|ful|fully|ment|ments|some|hood|like|wards?|men|man|teen|fulness)$/.exec(
			w
		);
	if (suffix && hasVowel(suffix[1].slice(0, -1)))
		return englishWord(suffix[1]) + (/^(lessly|lessness|fully|fulness)$/.test(suffix[2]) ? 2 : 1);

	const ed = /^(.*[^e])ed$/.exec(w);
	if (ed && hasVowel(ed[1]) && !/[iu]$/.test(ed[1]))
		return stem(ed[1]) + (/[td]$/.test(ed[1]) || SYLLABIC_L.test(ed[1]) ? 1 : 0);

	// headaches and the like: the ache is one
	if (/(?:d|r|t|th|k|h|y)aches$/.test(w)) w = w.replace(/es$/, 'e');

	const es = /^(.*[^aeiou])es$/.exec(w);
	if (es && hasVowel(es[1]))
		return (
			stem(es[1]) + (/(?:[sxzcg]|[cs]h|[^aeiour]r)$/.test(es[1]) || SYLLABIC_L.test(es[1]) ? 1 : 0)
		);

	const e = /^(.*[^aeiou])e$/.exec(w);
	if (e && hasVowel(e[1]))
		return stem(e[1]) + (SYLLABIC_L.test(e[1]) || /[^aeiourwy]r$/.test(e[1]) ? 1 : 0);

	return stem(w);
}

function stem(w: string): number {
	// rhy-thm, pris-m: the m is sung on a vowel nobody writes
	return vowelSounds(w) + (/(?:s|th)ms?$/.test(w) ? 1 : 0);
}

/** Roses, wanted: the ending is a syllable of its own. */
function sounded(base: string, ending: string): boolean {
	if (ending === 's' || ending === 'es') return /(?:[sxz]|ch|sh|[cgsz]e)$/.test(base);
	return (ending === 'd' || ending === 'ed') && /[td]e?$/.test(base);
}

const ENDINGS: [string, number][] = [
	['s', 0],
	['es', 0],
	['d', 0],
	['ed', 0],
	['ly', 1],
	['ing', 1],
	['ings', 1],
	['ness', 1],
	['less', 1]
];

function listed(w: string): number | null {
	const exact = EXCEPTIONS.get(w);
	if (exact !== undefined) return exact;
	for (const [ending, add] of ENDINGS) {
		if (!w.endsWith(ending)) continue;
		const base = w.slice(0, -ending.length);
		const n =
			EXCEPTIONS.get(base) ?? (ending.startsWith('ing') ? EXCEPTIONS.get(base + 'e') : undefined);
		if (n !== undefined && base.length > 2) return n + add + (sounded(base, ending) ? 1 : 0);
	}
	return null;
}

/** Contractions, by what is left of the apostrophe's right side. */
function contracted(w: string): number {
	const cut = w.lastIndexOf("'");
	const head = w.slice(0, cut);
	const tail = w.slice(cut + 1);
	// o'er, ne'er, e'en, whene'er: the v is gone and its syllable with it
	const er = /^(.*?)[eo]'e[nr](.*)/.exec(w);
	if (er) return (hasVowel(er[1]) ? englishWord(er[1]) : 0) + 1 + (er[2] ? englishWord(er[2]) : 0);
	if (!hasVowel(head)) {
		// d'you, t'was, l'amour lean on what follows; c'mon and g'day have a vowel nobody writes
		const leans = /^[dlt]$/.test(head) && /^[aeiouyw]/.test(tail);
		return (leans ? 0 : englishWord(head)) + englishWord(tail);
	}
	if (tail === '') return englishWord(head.endsWith('in') ? head + 'g' : head);
	if (tail === 't' && head.endsWith('n')) {
		const verb = head.slice(0, -1);
		return /^(ca|wo|do|sha|ai|are|were)$/.test(verb) ? 1 : englishWord(verb) + 1;
	}
	const open = /[aeiouyw]$/.test(head) || /(?:here|there|where)$/.test(head);
	switch (tail) {
		case 's':
			return englishWord(head) + (/(?:[sxz]|ch|sh|[cgsz]e)$/.test(head) ? 1 : 0);
		case 'd':
			return englishWord(head) + (/[td]$/.test(head) ? 1 : 0);
		case 'll':
		case 've':
		case 're':
			return englishWord(head) + (open ? 0 : 1);
		case 'm':
			return englishWord(head);
		case 'r':
		case 'rs':
			// pow'r, flow'rs, but wint'r
			return englishWord(head) + (open ? 0 : 1);
		default:
			// rock'n'roll; ev'ry, wand'ring, heav'n
			return englishWord(head) + (/^n'/.test(tail) || tail === 'n' ? 0 : englishWord(tail));
	}
}

/** Syllables of one word: lower case a-z and ' only. */
export function englishWord(w: string): number {
	const known = listed(w);
	if (known !== null) return known;
	if (/n'(?!t$)/.test(w) && /[a-z]'n'[a-z]/.test(w))
		return w.split("'n'").reduce((sum, part) => sum + englishWord(part), 1);
	if (w.includes("'")) return contracted(w);
	if (w.startsWith('every') && w.length > 5) return 2 + englishWord(w.slice(5));
	// forever-more, business-woman: before "fore" is found in the first
	for (let cut = w.length - 3; cut >= 6; cut--) {
		const known = EXCEPTIONS.get(w.slice(0, cut));
		if (known !== undefined && canFollow(w.slice(cut))) return known + englishWord(w.slice(cut));
	}
	for (let cut = 3; cut <= Math.min(9, w.length - 2); cut++) {
		const first = w.slice(0, cut);
		if (FIRST_PARTS.has(first) && canFollow(w.slice(cut)))
			return byRule(first) + englishWord(w.slice(cut));
	}
	return byRule(w);
}
