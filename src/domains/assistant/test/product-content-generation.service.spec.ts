/// <reference types="jest" />
import { buildUserMessage } from 'src/domains/assistant/services/product-content-generation.service';

const STORE_ID = 'b2c3d4e5-0000-4000-8000-000000000002';

describe('buildUserMessage', () => {
  it('sends the name, the description without HTML, and the categories', () => {
    const message = buildUserMessage({
      storeId: STORE_ID,
      name: 'Linen Shirt',
      description: '<p>Breathable <strong>linen</strong>.</p>',
      categoryNames: ['Men', 'Shirts'],
    });

    expect(message).toBe(
      [
        'Product name: Linen Shirt',
        'Existing description: Breathable linen .',
        'Categories: Men, Shirts',
      ].join('\n'),
    );
  });

  it("lists a bundle's contents so the copy describes what's in it", () => {
    const message = buildUserMessage({
      storeId: STORE_ID,
      name: 'Collection of Shoes',
      bundleItems: ['Star Kicks Light-Ups', 'Cosy Home Slippers x2'],
    });

    expect(message).toBe(
      [
        'Product name: Collection of Shoes',
        'Bundle contents (sold together at one price): Star Kicks Light-Ups; Cosy Home Slippers x2',
      ].join('\n'),
    );
  });

  it('leaves out lines with nothing to say', () => {
    expect(
      buildUserMessage({
        storeId: STORE_ID,
        name: 'Mug',
        categoryNames: [],
        bundleItems: [],
      }),
    ).toBe('Product name: Mug');
  });
});
