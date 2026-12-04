import { BadRequestException } from '@nestjs/common';
import {
  bundleSelectionKey,
  choiceNames,
  describeBundlePicks,
  normaliseBundleSelections,
  normaliseOptionName,
  stockLinesOf,
} from '../bundle-selections';
import { sumQtyByVariant } from 'src/domains/commerce/inventory/services/inventory-stock.service';

const items = [
  { componentProductId: 'sheet', quantity: 1 },
  { componentProductId: 'pillow', quantity: 2 },
];

describe('normaliseBundleSelections', () => {
  it('lets a lone pick cover the item’s whole quantity, as older clients send it', () => {
    expect(
      normaliseBundleSelections(items, [
        { componentProductId: 'sheet', variantId: 'white' },
        { componentProductId: 'pillow', variantId: 'grey' },
      ]),
    ).toEqual([
      { componentProductId: 'sheet', variantId: 'white', quantity: 1 },
      { componentProductId: 'pillow', variantId: 'grey', quantity: 2 },
    ]);
  });

  it('takes a pick per unit, and merges units of the same variant', () => {
    expect(
      normaliseBundleSelections(items, [
        { componentProductId: 'sheet', variantId: 'white' },
        { componentProductId: 'pillow', variantId: 'grey', quantity: 1 },
        { componentProductId: 'pillow', variantId: 'white', quantity: 1 },
      ]),
    ).toEqual([
      { componentProductId: 'sheet', variantId: 'white', quantity: 1 },
      { componentProductId: 'pillow', variantId: 'grey', quantity: 1 },
      { componentProductId: 'pillow', variantId: 'white', quantity: 1 },
    ]);

    expect(
      normaliseBundleSelections(items, [
        { componentProductId: 'sheet', variantId: 'white' },
        { componentProductId: 'pillow', variantId: 'grey', quantity: 1 },
        { componentProductId: 'pillow', variantId: 'grey', quantity: 1 },
      ]),
    ).toContainEqual({
      componentProductId: 'pillow',
      variantId: 'grey',
      quantity: 2,
    });
  });

  it('refuses picks that miss an item, overshoot it, or name an item not in the bundle', () => {
    expect(() =>
      normaliseBundleSelections(items, [
        { componentProductId: 'sheet', variantId: 'white' },
      ]),
    ).toThrow(BadRequestException);
    expect(() =>
      normaliseBundleSelections(items, [
        { componentProductId: 'sheet', variantId: 'white' },
        { componentProductId: 'pillow', variantId: 'grey', quantity: 3 },
      ]),
    ).toThrow(BadRequestException);
    expect(() =>
      normaliseBundleSelections(items, [
        { componentProductId: 'sheet', variantId: 'white' },
        { componentProductId: 'pillow', variantId: 'grey' },
        { componentProductId: 'duvet', variantId: 'x' },
      ]),
    ).toThrow(BadRequestException);
  });
});

describe('bundleSelectionKey', () => {
  it('is the same for the same picks in any order, and differs for different picks', () => {
    const a = [
      { componentProductId: 'sheet', variantId: 'white', quantity: 1 },
      { componentProductId: 'pillow', variantId: 'grey', quantity: 2 },
    ];
    expect(bundleSelectionKey(a)).toBe(bundleSelectionKey([...a].reverse()));
    expect(bundleSelectionKey(a)).not.toBe(
      bundleSelectionKey([
        { componentProductId: 'sheet', variantId: 'grey', quantity: 1 },
        { componentProductId: 'pillow', variantId: 'grey', quantity: 2 },
      ]),
    );
  });
});

describe('normaliseOptionName', () => {
  it('reads Colour and color as one option', () => {
    expect(normaliseOptionName(' Colour ')).toBe('color');
    expect(normaliseOptionName('Size')).toBe('size');
  });
});

describe('stock from bundle lines', () => {
  const bundleLine = {
    variantId: 'placeholder',
    quantity: 2,
    metadata: {
      bundleSelections: [
        {
          componentProductId: 'sheet',
          variantId: 'white',
          quantity: 1,
          componentName: 'Luxe Sheet',
          variantTitle: 'Queen / White',
        },
        {
          componentProductId: 'pillow',
          variantId: 'grey',
          quantity: 2,
          componentName: 'Pillow',
          variantTitle: 'Grey',
        },
      ],
    },
  };

  it('moves the picked variants, never the bundle’s placeholder', () => {
    expect(stockLinesOf([bundleLine])).toEqual([
      { variantId: 'white', quantity: 2 },
      { variantId: 'grey', quantity: 4 },
    ]);
  });

  it('sums bundle picks with plain lines of the same variant', () => {
    const totals = sumQtyByVariant([
      bundleLine,
      { variantId: 'grey', quantity: 1 },
    ]);
    expect(totals.get('grey')).toBe(5);
    expect(totals.get('white')).toBe(2);
    expect(totals.has('placeholder')).toBe(false);
  });

  it('describes the picks in words for invoices and emails', () => {
    expect(describeBundlePicks(bundleLine)).toBe(
      'Luxe Sheet – Queen / White, Pillow – Grey ×2',
    );
    expect(describeBundlePicks({ metadata: null })).toBe('');
  });
});

describe('choiceNames', () => {
  it('names a choice by the words the products share, and each option by the rest', () => {
    expect(
      choiceNames([
        'Archipelago Jasmine Jar Candle',
        'Archipelago Bergamot Tobacco Jar Candle',
        'Archipelago Soho Jar Candle',
      ]),
    ).toEqual({
      label: 'Archipelago Jar Candle',
      short: ['Jasmine', 'Bergamot Tobacco', 'Soho'],
    });
    expect(
      choiceNames([
        'Broderie Cotton Towel Set',
        'Flove Cotton Towel Set',
        'Elegante Towel Set',
      ]),
    ).toEqual({
      label: 'Towel Set',
      short: ['Broderie Cotton', 'Flove Cotton', 'Elegante'],
    });
  });

  it('ignores case, and falls back to full names when the rest would clash', () => {
    expect(
      choiceNames(['Lana Throw blanket', 'Ava Throw Blanket']).short,
    ).toEqual(['Lana', 'Ava']);
    expect(choiceNames(['Deluxe Towel', 'Deluxe Towel']).short).toEqual([
      'Deluxe Towel',
      'Deluxe Towel',
    ]);
  });
});
