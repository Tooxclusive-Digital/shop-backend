import { PgDialect } from 'drizzle-orm/pg-core';
import { barcodeStartsWith, staffProductSearch } from '../barcode-search';

const params = (sql: Parameters<PgDialect['sqlToQuery']>[0]) =>
  new PgDialect().sqlToQuery(sql).params;

describe('searching by barcode', () => {
  it('reads a barcode from its first digit', () => {
    expect(params(barcodeStartsWith('48201937')!)).toEqual(['48201937%']);
  });

  it.each(['8', '500'])('leaves barcodes out of a search for "%s"', (word) => {
    expect(barcodeStartsWith(word)).toBeUndefined();
    expect(params(staffProductSearch(word))).toEqual([`%${word}%`]);
  });

  it('finds a product by part of its name, or the start of a SKU or barcode', () => {
    expect(params(staffProductSearch(' king '))).toEqual([
      '%king%',
      'king%',
      'king%',
    ]);
  });
});
