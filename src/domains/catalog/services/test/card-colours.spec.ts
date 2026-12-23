import { mapProductAttributes } from '../../mappers/product.mapper';
import { ProductsService } from '../products.service';

/** Cards on home rows and suggestions show the merchant's own colours. */
describe('the options on a listing card', () => {
  const cards = async (rows: unknown[], ids = ['shirt', 'towel']) => {
    const findMany = jest.fn(async () => rows);
    const svc = Object.create(ProductsService.prototype);
    svc.db = { query: { productOptions: { findMany } } };
    return { findMany, options: await svc.cardOptions('co', ids) };
  };

  it("keeps the merchant's colour for each value that has one", async () => {
    const { options } = await cards([
      {
        id: 'o1',
        productId: 'shirt',
        name: 'Colour',
        position: 1,
        values: [
          { value: 'Rose', color: { name: 'Rose', hex: '#E7A1B0' } },
          { value: 'Sky print', color: null },
        ],
      },
      {
        id: 'o2',
        productId: 'shirt',
        name: 'Size',
        position: 2,
        values: [{ value: 'M', color: null }],
      },
    ]);

    const [colour, size] = mapProductAttributes({
      options: options.get('shirt'),
    } as any);
    expect(colour).toMatchObject({
      name: 'Colour',
      options: ['Rose', 'Sky print'],
      optionSwatches: [{ value: 'Rose', hex: '#E7A1B0' }],
    });
    expect(size).toMatchObject({ options: ['M'], optionSwatches: [] });
    expect(options.has('towel')).toBe(false);
  });

  it('asks for nothing when no product has options', async () => {
    const { findMany, options } = await cards([], []);
    expect(findMany).not.toHaveBeenCalled();
    expect(options.size).toBe(0);
  });
});
