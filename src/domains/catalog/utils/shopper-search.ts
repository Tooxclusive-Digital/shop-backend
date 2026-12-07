import { SEARCH_SYNONYM_GROUPS } from './search-synonyms';

/**
 * What a shopper types into a store's search box, turned into terms the
 * database can match against a product's words: its name, description,
 * categories and option values (see shopper-search-sql.ts).
 *
 * Every term has to match somewhere, in any order, so "white king sheet"
 * finds a "Sheet Set" in the King size and White colour. A term matches
 * at the start of a word, which also covers plurals and half-typed words
 * ("sheet" finds "Sheets", "she" finds "Sheet") without matching inside
 * other words ("men" doesn't find "women").
 */
export type ShopperSearchTerm = {
  /**
   * What was typed, and its singular. Matched at the start of a word.
   * Two words that name one thing ("bed sheet") are one term.
   */
  typed: string[];
  /**
   * Other words for the same thing (search-synonyms.ts). Matched as whole
   * words, plural allowed, so a short synonym like "tee" doesn't find
   * "teen".
   */
  synonyms: string[];
};

const MAX_QUERY_LENGTH = 100;
const MAX_TERMS = 8;

/** Dropped unless the search is nothing but these. */
const STOP_WORDS = new Set([
  'a',
  'an',
  'and',
  'the',
  'for',
  'of',
  'with',
  'in',
  'on',
  'to',
  'or',
  'my',
]);

/** Lower-case words: letters and digits only, so no pattern characters. */
export function searchWords(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
}

/**
 * The singular of a plural shop word, or null. Rough on purpose: the
 * plural itself is matched too, and a term matches at the start of a
 * word, so an imperfect singular only has to be a prefix of the real one
 * ("pillowcases" → "pillowcase", "dresses" → "dress").
 */
export function singularOf(word: string): string | null {
  if (word.length <= 3 || /\d/.test(word)) return null;
  if (word.endsWith('ies') && word.length > 4) return `${word.slice(0, -3)}y`;
  if (/(?:ss|x|z|ch|sh)es$/.test(word)) return word.slice(0, -2);
  if (word.endsWith('s') && !/(?:ss|us|is)$/.test(word))
    return word.slice(0, -1);
  return null;
}

/** Each phrase to the other phrases in its group(s). */
export function buildSynonymIndex(
  groups: readonly (readonly string[])[],
): Map<string, string[]> {
  const index = new Map<string, string[]>();
  for (const group of groups) {
    const members = group.map((m) => searchWords(m).join(' ')).filter(Boolean);
    for (const member of members) {
      const others = members.filter((o) => o !== member);
      index.set(member, [
        ...new Set([...(index.get(member) ?? []), ...others]),
      ]);
    }
  }
  return index;
}

const SYNONYMS = buildSynonymIndex(SEARCH_SYNONYM_GROUPS);

/** The phrase as typed and with its last word singular. */
function typedForms(words: string[]): string[] {
  const last = singularOf(words[words.length - 1]);
  const forms = [words.join(' ')];
  if (last) forms.push([...words.slice(0, -1), last].join(' '));
  return forms;
}

function synonymsOf(forms: string[]): string[] | null {
  for (const form of forms) {
    const found = SYNONYMS.get(form);
    if (found) return found.filter((s) => !forms.includes(s));
  }
  return null;
}

export function parseShopperSearch(query: string): ShopperSearchTerm[] {
  let words = searchWords(query.slice(0, MAX_QUERY_LENGTH));
  const content = words.filter((w) => !STOP_WORDS.has(w));
  if (content.length) words = content;

  const terms: ShopperSearchTerm[] = [];
  for (let i = 0; i < words.length && terms.length < MAX_TERMS; i++) {
    // Two words with their own synonyms ("bed sheet", "t shirt") stay
    // one term, so they also match written as one word.
    if (i + 1 < words.length) {
      const pair = typedForms(words.slice(i, i + 2));
      const pairSynonyms = synonymsOf(pair);
      if (pairSynonyms) {
        terms.push({ typed: pair, synonyms: pairSynonyms });
        i++;
        continue;
      }
    }
    // A single letter (the "s" of "men's") would match nearly everything.
    if (words[i].length < 2) continue;
    const typed = typedForms([words[i]]);
    terms.push({ typed, synonyms: synonymsOf(typed) ?? [] });
  }
  return terms;
}

/** Words of a phrase may be apart, hyphenated or run together. */
const GAP = '[[:space:]-]*';

function phrasePattern(phrase: string): string {
  return searchWords(phrase).join(GAP);
}

/**
 * A Postgres regular expression (for `~*`) that matches the term in a
 * product's text. `\m` is Postgres's start of word, `\M` its end.
 */
export function termPattern(term: ShopperSearchTerm): string {
  const alternatives = [
    ...term.typed.map(phrasePattern),
    ...term.synonyms.map((s) => `${phrasePattern(s)}(?:e?s)?\\M`),
  ];
  return `\\m(?:${alternatives.join('|')})`;
}

/**
 * The term as typed, without its synonyms: a name with the shopper's own
 * word ranks above one with another word for it.
 */
export function typedPattern(term: ShopperSearchTerm): string {
  return `\\m(?:${term.typed.map(phrasePattern).join('|')})`;
}
