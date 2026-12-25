// How many syllables a Swedish word is sung with. Every vowel letter is one, but for the vowel
// pairs that came with loanwords (paus, soul), the -ion of station, and words that kept the
// spelling of another language (garage, jeans).

/** Words the rules miss, by their syllables. Endings (-s, -en, -ar ...) are taken off first. */
const IRREGULAR: Record<number, string> = {
	1: `beige cruise date fake game hmm hype juice leif life like line live love made make mm nice rave
		scen site skate style suite tape time vibe wave wien`,
	2: `baby boutique college collier dj haiti image julie louise marie michael ok portier
		ragtime sofie sverige tv`,
	3: `amelie bastion emilie hawaii natalie rosalie`,
	4: `zoologi`
};

const EXCEPTIONS = new Map<string, number>();
for (const [n, words] of Object.entries(IRREGULAR))
	for (const w of words.split(/\s+/)) EXCEPTIONS.set(w, Number(n));

const ENDINGS: [string, number][] = [
	['s', 0],
	['t', 0],
	['n', 0],
	['r', 1],
	['en', 1],
	['et', 1],
	['er', 1],
	['ar', 1],
	['ers', 1],
	['ars', 1],
	['ens', 1],
	['ets', 1],
	['arna', 2],
	['erna', 2]
];

function listed(w: string): number | null {
	const exact = EXCEPTIONS.get(w);
	if (exact !== undefined) return exact;
	for (const [ending, add] of ENDINGS) {
		if (!w.endsWith(ending)) continue;
		const base = w.slice(0, -ending.length);
		const n = EXCEPTIONS.get(base) ?? (add > 0 ? EXCEPTIONS.get(base + 'e') : undefined);
		// live-t, vibe-n: with a letter after it the silent e is heard
		const heard = /[^i]e$/.test(base) && /^[tn]$/.test(ending) ? 1 : 0;
		if (n !== undefined && base.length > 2) return n + add + heard;
	}
	return null;
}

/** Loanwords whose last e is silent, also as the first half of a Swedish compound. */
const SILENT_E =
	/(ervic|restig|orang|(?:pipe|on|off)lin|[cs]tyl|champagn|bourgogn|charlott|baguett|guid|chok|bas(?=eball)|(?:gar|bag|ss|nt|ot|rt|ll|fl|ck|it|il|ul)ag)e(?=s?$|[bdfghjklmpv])/g;
/** English words whose two vowel letters are one sound; elsewhere "ea" and "oa" are two (te-a-ter). */
const ENGLISH_PAIR =
	/(t|dr|str|cr)eam|(b|h)eat(?![aer])|(br|sp|sn|t|st)eak|j(ea)n|cl(ea)|(rel|l)eas|(b|p)each|leader|heav|^deal|(c)oach|(r)oad|(t|r)oast|(b)oard|(g)oal/g;

/** Vowel letters that share a syllable become one; every other one keeps its own. */
function joinVowels(w: string): string {
	return (
		w
			.replace(SILENT_E, '$1')
			.replace(ENGLISH_PAIR, (m) => m.replace(/ea|oa/, 'e'))
			.replace(/qu(?=[aeiouyåäö])/g, 'kv')
			.replace(/gui(?=d)/g, 'gi')
			.replace(/kiosk/g, 'kosk')
			.replace(/diesel/g, 'disel')
			.replace(/blues/g, 'blus')
			.replace(/musei/g, 'muse.i')
			.replace(/aero/g, 'äro')
			// yoga, nyår has a real y; cowboy, spray, hockey
			.replace(/^y(?=[aeouåäö])/, 'j')
			.replace(/([aeo])y/g, '$1j')
			// sta-tion, vi-sion, re-fle-xion, re-li-gion, mil-lion; infek-tiös
			.replace(/([tsx]|sh|lig|ll)i(?=on)/g, '$1')
			.replace(/([tg])i(?=ös)/g, '$1')
			// zom-bie, hip-pie, but se-ri-e
			.replace(/(pp|ll|ss|nn|mb|rl|dd|ok|lf|x|ov|gg)ie(?!n|u)/g, '$1i')
			// paus, Eu-ro-pa (but mu-se-um), soul (but o-ut-säg-lig)
			.replace(/au/g, 'a')
			.replace(/reum/g, 'rem')
			// be-un-dra, tre-ud-dig
			.replace(/beu(?=n|pp)|treu(?=dd)/g, (m) => m.slice(0, -1) + '.u')
			.replace(/eu(?!m)/g, 'e')
			.replace(/^ou(?=[tnp])/, 'o.u')
			.replace(/ou/g, 'o')
			// trai-ler (but na-iv, mo-sa-ik, U-kra-i-na), Ein-ar (but a-te-ist, pro-te-in), broi-ler
			.replace(/ukrai|kai(?=n)|dai(?=s)/g, (m) => m.slice(0, -1) + '.i')
			.replace(/ai(?!v|sk|k(?:en|er|erna)?$)/g, 'a')
			.replace(/stein/g, 'sten')
			.replace(/ei(?!s[tkm]|n(?:en|et|er|erna|s)?$)/g, 'e')
			.replace(/oi(?=l)/g, 'o')
			// cool, Haag; jeep (but le-en-de, i-dé-er, mu-se-et, i-de-ell)
			.replace(/(mus|jubil|sol|^t)ee(?=ts?$)|(re|de|be)e(?=ll|dig)/g, (m) => m.slice(0, -1) + '.e')
			.replace(/([aouäöi])\1/g, '$1')
			.replace(/ee(?!nde|r)/g, 'e')
	);
}

/** By the rules alone; exported for the tests of the rules. */
export function byRule(w: string): number {
	return joinVowels(w).match(/[aeiouyåäöéèêàáüæøóíú]/g)?.length ?? 0;
}

/** Syllables of one word: lower case letters and ' only. */
export function swedishWord(w: string): number {
	return listed(w) ?? byRule(w.replaceAll("'", ''));
}
