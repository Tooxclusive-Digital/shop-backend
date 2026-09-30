import { applyBundleListingSummaries } from '../bundle-listing.mapper';
import type { BundleListingSummary } from '../../services/bundle-availability.service';

const card = (id: string) => ({
  id,
  name: id,
  price: '0',
  regular_price: '0',
  sale_price: null as string | null,
  on_sale: false,
  price_html: '₦0.00',
  stock_quantity: 0,
  stock_status: 'outofstock',
});

const summary = (
  price: BundleListingSummary['price'],
  stock = 3,
): Map<string, BundleListingSummary> => new Map([['bundle', { price, stock }]]);

describe('applyBundleListingSummaries', () => {
  it('leaves products that are not bundles alone', () => {
    const items = [card('shirt')];

    const out = applyBundleListingSummaries(
      items,
      summary({
        regularMin: 1,
        regularMax: 1,
        min: 1,
        max: 1,
        discountPercent: 0,
      }),
    );

    expect(out[0]).toBe(items[0]);
  });

  it('shows a discounted bundle as a sale: separate price struck through, bundle price after', () => {
    const [out] = applyBundleListingSummaries(
      [card('bundle')],
      summary({
        regularMin: 26000,
        regularMax: 26000,
        min: 23400,
        max: 23400,
        discountPercent: 10,
      }),
      'NGN',
      (min, max) => (min === max ? `N${min}` : `N${min}-N${max}`),
    );

    expect(out).toMatchObject({
      price: '23400',
      regular_price: '26000',
      sale_price: '23400',
      on_sale: true,
      price_html: '<del>N26000</del> <ins>N23400</ins>',
      stock_quantity: 3,
      stock_status: 'instock',
    });
  });

  it('shows a range when the items’ options differ in price, and no sale without a discount', () => {
    const [out] = applyBundleListingSummaries(
      [card('bundle')],
      summary({
        regularMin: 18000,
        regularMax: 22000,
        min: 18000,
        max: 22000,
        discountPercent: 0,
      }),
      'NGN',
      (min, max) => (min === max ? `N${min}` : `N${min}-N${max}`),
    );

    expect(out).toMatchObject({
      price: '18000',
      on_sale: false,
      sale_price: null,
      price_html: 'N18000-N22000',
    });
  });

  it('marks a bundle whose items cannot fill one as out of stock', () => {
    const [out] = applyBundleListingSummaries(
      [card('bundle')],
      summary(null, 0),
    );

    expect(out.stock_status).toBe('outofstock');
    // A fixed bundle keeps the price its listing already has.
    expect(out.price_html).toBe('₦0.00');
  });

  it('only writes fields the listing already has', () => {
    const linked = {
      id: 'bundle',
      name: 'Box',
      price_html: '0',
      on_sale: false,
    };

    const [out] = applyBundleListingSummaries(
      [linked],
      summary({
        regularMin: 100,
        regularMax: 100,
        min: 90,
        max: 90,
        discountPercent: 10,
      }),
      'NGN',
      (min) => `${min}`,
    );

    expect(Object.keys(out).sort()).toEqual(
      ['id', 'name', 'on_sale', 'price_html'].sort(),
    );
    expect(out).toMatchObject({
      on_sale: true,
      price_html: '<del>100</del> <ins>90</ins>',
    });
  });

  it('updates the placeholder variant too, since the storefront trusts variations for stock', () => {
    const withVariant = {
      ...card('bundle'),
      variations: [
        {
          id: 'placeholder',
          price: '0',
          regular_price: '0',
          sale_price: '',
          on_sale: false,
          stock_quantity: 0,
          stock_status: 'outofstock',
          in_stock: false,
        },
      ],
    };

    const [out] = applyBundleListingSummaries(
      [withVariant],
      summary({
        regularMin: 100,
        regularMax: 100,
        min: 90,
        max: 90,
        discountPercent: 10,
      }),
    );

    expect(out.variations[0]).toMatchObject({
      price: '90',
      regular_price: '100',
      sale_price: '90',
      on_sale: true,
      stock_quantity: 3,
      stock_status: 'instock',
      in_stock: true,
    });
  });

  it('writes the bare stock number the grouped hub sends', () => {
    const [out] = applyBundleListingSummaries(
      [{ id: 'bundle', name: 'Box', stock: 0 }],
      summary(null, 5),
    );

    expect(out.stock).toBe(5);
  });
});
