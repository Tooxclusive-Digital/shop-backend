import {
  buildSynonymIndex,
  parseShopperSearch,
  searchWords,
  singularOf,
  termPattern,
  typedPattern,
} from '../shopper-search';
import { SEARCH_SYNONYM_GROUPS } from '../search-synonyms';

/**
 * Postgres's `\m` / `\M` (start / end of word) and `[[:space:]-]` in the
 * JavaScript dialect, so the patterns can be checked here against product
 * text the way the database will run them with `~*`.
 */
const matches = (pattern: string, text: string) =>
  new RegExp(
    pattern
      .replace(/\\m/g, '(?<![\\p{L}\\p{N}_])')
      .replace(/\\M/g, '(?![\\p{L}\\p{N}_])')
      .replace(/\[\[:space:\]-\]/g, '[\\s-]'),
    'iu',
  ).test(text);

/** Whether every term of the search is found in the text. */
const finds = (search: string, text: string) =>
  parseShopperSearch(search).every((t) => matches(termPattern(t), text));

describe('shopper search', () => {
  it('reads words of letters and digits only', () => {
    expect(searchWords("Men's 100% Cotton T-Shirt")).toEqual([
      'men',
      's',
      '100',
      'cotton',
      't',
      'shirt',
    ]);
  });

  it('finds the singular of plural shop words', () => {
    expect(singularOf('sheets')).toBe('sheet');
    expect(singularOf('dresses')).toBe('dress');
    expect(singularOf('boxes')).toBe('box');
    expect(singularOf('accessories')).toBe('accessory');
    expect(singularOf('shoes')).toBe('shoe');
    expect(singularOf('glass')).toBeNull();
    expect(singularOf('bus')).toBeNull();
    expect(singularOf('200s')).toBeNull();
  });

  it('finds a sheet set from "bedsheet", one word or two', () => {
    expect(finds('bedsheet', 'Luxe Cotton Sheet Set')).toBe(true);
    expect(finds('bedsheets', 'Luxe Cotton Sheet Set')).toBe(true);
    expect(finds('bed sheet', 'Luxe Cotton Sheet Set')).toBe(true);
    expect(finds('Bed-Sheet', 'Luxe Cotton Sheet Set')).toBe(true);
  });

  it('finds the other way round too', () => {
    expect(finds('sheet', 'Egyptian Bedsheet')).toBe(true);
    expect(finds('sheet', 'Egyptian bed-sheets')).toBe(true);
  });

  it('needs every word, in any order and anywhere in the text', () => {
    const text = 'Sheet Set Bed Linen King Queen White Grey';
    expect(finds('white king sheet', text)).toBe(true);
    expect(finds('king sheets in white', text)).toBe(true);
    expect(finds('white king duvet', text)).toBe(false);
  });

  it('matches plurals and half-typed words', () => {
    expect(finds('towels', 'Deluxe Towel Collection')).toBe(true);
    expect(finds('towel', 'Hand Towels')).toBe(true);
    expect(finds('tow', 'Deluxe Towel Collection')).toBe(true);
  });

  it("doesn't match inside another word", () => {
    expect(finds('men', "Women's Kaftan")).toBe(false);
    expect(finds('men', "Men's Kaftan")).toBe(true);
  });

  it('matches synonyms as whole words only', () => {
    expect(finds('t-shirt', 'Classic Tee')).toBe(true);
    expect(finds('tshirt', 'Classic T Shirt')).toBe(true);
    expect(finds('t shirt', 'Teen Hoodie')).toBe(false);
    expect(finds('trainers', 'Canvas Sneakers')).toBe(true);
    expect(finds('gray', 'Grey Throw')).toBe(true);
  });

  it('drops filler words and single letters', () => {
    expect(parseShopperSearch("sheets for the men's bed")).toEqual([
      { typed: ['sheets', 'sheet'], synonyms: ['bedsheet', 'bed sheet'] },
      { typed: ['men'], synonyms: [] },
      { typed: ['bed'], synonyms: [] },
    ]);
  });

  it('keeps a search of only filler words', () => {
    expect(parseShopperSearch('the')).toEqual([
      { typed: ['the'], synonyms: [] },
    ]);
  });

  it('has no terms for a search without letters or digits', () => {
    expect(parseShopperSearch('  -- %% ')).toEqual([]);
  });

  it('builds the Postgres pattern', () => {
    const [term] = parseShopperSearch('bedsheet');
    expect(termPattern(term)).toBe(
      '\\m(?:bedsheet|bed[[:space:]-]*sheet(?:e?s)?\\M|sheet(?:e?s)?\\M)',
    );
  });

  it('ranks the word as typed apart from its synonyms', () => {
    const [term] = parseShopperSearch('duvets');
    expect(matches(termPattern(term), 'Charis Quilt Set')).toBe(true);
    expect(matches(typedPattern(term), 'Charis Quilt Set')).toBe(false);
    expect(matches(typedPattern(term), 'Lightweight Duvet')).toBe(true);
  });

  it('keeps synonym entries to plain words', () => {
    for (const group of SEARCH_SYNONYM_GROUPS) {
      for (const member of group) {
        expect(member).toMatch(/^[a-z0-9]+(?: [a-z0-9]+)*$/);
      }
    }
  });

  it('links each word to the rest of its group', () => {
    const index = buildSynonymIndex([['sofa', 'couch', 'settee']]);
    expect(index.get('couch')).toEqual(['sofa', 'settee']);
  });
});
