/**
 * Ìtura's catalogue for the public demo (docs/demo/catalogue.md), with
 * photos from Unsplash, hotlinked as the Unsplash API asks (credited on
 * the store's Photo credits page). Generated from the photo shortlists:
 * 42 products in round 1, the other 17 and the gift box in round 2
 * (backend/scratch/demo-photos). Where no photo matched the catalogue,
 * the product follows its photo: #43 is the Iroko Lounge Chair, and the
 * colours are the photos' colours.
 *
 * Prices are naira. A product with more than one photo colour gets a
 * Colour option; with sizes, a Size option.
 */
export type DemoPhoto = {
  colour: string;
  url: string;
  page: string;
  photographer: string;
  photographerUrl: string;
  downloadLocation: string;
};

export type DemoProduct = {
  ref: number;
  name: string;
  category: string;
  description: string;
  price: number;
  sizes: string[] | null;
  /** Prices by size where they differ (bedding, towels). */
  sizePrices: Record<string, number> | null;
  /** Stocked at both locations, or only at the Ikeja warehouse. */
  where: 'both' | 'ikeja';
  photos: DemoPhoto[];
};

/** Unsplash serves any size from the raw URL; a sensible one for a shop. */
export function photoUrl(p: DemoPhoto): string {
  return `${p.url}&w=1600&q=80&fm=jpg&fit=max`;
}

/** A product's first photo, by name, or null. */
export function photoOf(name: string): string | null {
  const photo = DEMO_PRODUCTS.find((p) => p.name === name)?.photos[0];
  return photo ? photoUrl(photo) : null;
}

export const DEMO_CATEGORIES = [
  'Women',
  'Men',
  'Loungewear',
  'Accessories',
  'Home',
  'Furniture',
  'Fragrance',
  'Beauty',
] as const;

export const DEMO_PRODUCTS: DemoProduct[] = [
  {
    ref: 1,
    name: 'Adire Wrap Dress',
    category: 'Women',
    description:
      'A wrap dress in hand-dyed adire, tied at the waist and cut to flatter every size. Dyed in Abeokuta, made in Lagos.',
    price: 68000,
    sizes: ['XS', 'S', 'M', 'L', 'XL'],
    sizePrices: null,
    where: 'both',
    photos: [
      {
        colour: 'Rust',
        url: 'https://images.unsplash.com/photo-1681545290284-679e6291c440?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8MXx8YWZyaWNhbiUyMHdvbWFuJTIwaW5kaWdvJTIwZHJlc3N8ZW58MXx8fHwxNzk0NzcxMjkyfDA&ixlib=rb-4.1.0',
        page: 'https://unsplash.com/photos/a-woman-in-a-colorful-dress-holding-a-plate-Eg4uOBhEAgo',
        photographer: 'Graca Assane',
        photographerUrl: 'https://unsplash.com/@gracamateusassane',
        downloadLocation:
          'https://api.unsplash.com/photos/Eg4uOBhEAgo/download?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8MXx8YWZyaWNhbiUyMHdvbWFuJTIwaW5kaWdvJTIwZHJlc3N8ZW58MXx8fHwxNzk0NzcxMjkyfDA',
      },
      {
        colour: 'Indigo',
        url: 'https://images.unsplash.com/photo-1773991188331-5a62224146f6?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8N3x8YWZyaWNhbiUyMHdvbWFuJTIwaW5kaWdvJTIwZHJlc3N8ZW58MXx8fHwxNzk0NzcxMjkyfDA&ixlib=rb-4.1.0',
        page: 'https://unsplash.com/photos/woman-in-orange-hijab-and-blue-dress-leans-on-wall-NxwkdFjivlI',
        photographer: 'Amari Shutters',
        photographerUrl: 'https://unsplash.com/@asnanya',
        downloadLocation:
          'https://api.unsplash.com/photos/NxwkdFjivlI/download?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8N3x8YWZyaWNhbiUyMHdvbWFuJTIwaW5kaWdvJTIwZHJlc3N8ZW58MXx8fHwxNzk0NzcxMjkyfDA',
      },
    ],
  },
  {
    ref: 2,
    name: 'Ankara Puff-Sleeve Midi Dress',
    category: 'Women',
    description:
      'A puff-sleeve midi in bold Ankara, fitted at the waist and cut to move. Made in Lagos.',
    price: 72000,
    sizes: ['S', 'M', 'L', 'XL', 'XXL'],
    sizePrices: null,
    where: 'both',
    photos: [
      {
        colour: 'Fuchsia',
        url: 'https://images.unsplash.com/photo-1663044023448-7ad363482c91?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8NHx8YW5rYXJhJTIwZHJlc3MlMjB3b21hbnxlbnwxfHx8fDE3OTQ3NTI5MzB8MA&ixlib=rb-4.1.0',
        page: 'https://unsplash.com/photos/a-person-standing-next-to-a-tree-38wqbAHINxE',
        photographer: 'Delight Dzansi',
        photographerUrl: 'https://unsplash.com/@alkebulanprints',
        downloadLocation:
          'https://api.unsplash.com/photos/38wqbAHINxE/download?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8NHx8YW5rYXJhJTIwZHJlc3MlMjB3b21hbnxlbnwxfHx8fDE3OTQ3NTI5MzB8MA',
      },
    ],
  },
  {
    ref: 3,
    name: 'Ankara Two-Piece Set',
    category: 'Women',
    description:
      'Crop top and wide-leg trousers in a matching Ankara print. Wear them together or apart.',
    price: 85000,
    sizes: ['XS', 'S', 'M', 'L', 'XL'],
    sizePrices: null,
    where: 'both',
    photos: [
      {
        colour: 'Ochre & Navy',
        url: 'https://images.unsplash.com/photo-1663044023378-7316615967a0?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8NHx8YWZyaWNhbiUyMHByaW50JTIwdHdvJTIwcGllY2UlMjBzZXQlMjB3b21hbnxlbnwxfHx8fDE3OTQ3NTI5MzF8MA&ixlib=rb-4.1.0',
        page: 'https://unsplash.com/photos/a-woman-in-a-colorful-dress-nlfQLv7VeaU',
        photographer: 'Delight Dzansi',
        photographerUrl: 'https://unsplash.com/@alkebulanprints',
        downloadLocation:
          'https://api.unsplash.com/photos/nlfQLv7VeaU/download?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8NHx8YWZyaWNhbiUyMHByaW50JTIwdHdvJTIwcGllY2UlMjBzZXQlMjB3b21hbnxlbnwxfHx8fDE3OTQ3NTI5MzF8MA',
      },
      {
        colour: 'Blue Print',
        url: 'https://images.unsplash.com/photo-1745341955351-11745bdddc39?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8OHx8YWZyaWNhbiUyMHByaW50JTIwdHdvJTIwcGllY2UlMjBzZXQlMjB3b21hbnxlbnwxfHx8fDE3OTQ3NTI5MzF8MA&ixlib=rb-4.1.0',
        page: 'https://unsplash.com/photos/woman-poses-stylishly-in-front-of-a-building-2QgpnV9gL1k',
        photographer: 'Rodrigo Rodrigues | WOLF Λ R T',
        photographerUrl: 'https://unsplash.com/@wolfart32',
        downloadLocation:
          'https://api.unsplash.com/photos/2QgpnV9gL1k/download?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8OHx8YWZyaWNhbiUyMHByaW50JTIwdHdvJTIwcGllY2UlMjBzZXQlMjB3b21hbnxlbnwxfHx8fDE3OTQ3NTI5MzF8MA',
      },
    ],
  },
  {
    ref: 4,
    name: 'Silk Kaftan Dress',
    category: 'Women',
    description:
      'A flowing kaftan in soft silk satin, easy to wear from day to evening.',
    price: 95000,
    sizes: ['S/M', 'L/XL'],
    sizePrices: null,
    where: 'both',
    photos: [
      {
        colour: 'Teal',
        url: 'https://images.unsplash.com/photo-1791720080431-e3d23233a13d?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8NHx8a2FmdGFuJTIwZHJlc3MlMjB3b21hbnxlbnwxfHx8fDE3OTQ3NTI5MzF8MA&ixlib=rb-4.1.0',
        page: 'https://unsplash.com/photos/woman-in-teal-kaftan-opening-door-n95E3stqimM',
        photographer: 'sammy swae',
        photographerUrl: 'https://unsplash.com/@sammyswae',
        downloadLocation:
          'https://api.unsplash.com/photos/n95E3stqimM/download?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8NHx8a2FmdGFuJTIwZHJlc3MlMjB3b21hbnxlbnwxfHx8fDE3OTQ3NTI5MzF8MA',
      },
      {
        colour: 'Gold',
        url: 'https://images.unsplash.com/photo-1784854492614-07964f2ceb32?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8N3x8a2FmdGFuJTIwZHJlc3MlMjB3b21hbnxlbnwxfHx8fDE3OTQ3NTI5MzF8MA&ixlib=rb-4.1.0',
        page: 'https://unsplash.com/photos/elegant-woman-in-a-gold-kaftan-and-matching-headwrap-0FxJwK6LbPA',
        photographer: 'McFollis',
        photographerUrl: 'https://unsplash.com/@thisismcfollis',
        downloadLocation:
          'https://api.unsplash.com/photos/0FxJwK6LbPA/download?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8N3x8a2FmdGFuJTIwZHJlc3MlMjB3b21hbnxlbnwxfHx8fDE3OTQ3NTI5MzF8MA',
      },
    ],
  },
  {
    ref: 5,
    name: 'Linen Shirt Dress',
    category: 'Women',
    description:
      'A belted linen shirt dress with short sleeves and a relaxed fit.',
    price: 55000,
    sizes: ['XS', 'S', 'M', 'L', 'XL'],
    sizePrices: null,
    where: 'both',
    photos: [
      {
        colour: 'Terracotta',
        url: 'https://images.unsplash.com/photo-1789110853872-f416085557fa?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8M3x8bGluZW4lMjBzaGlydCUyMGRyZXNzfGVufDF8fHx8MTc5NDc1MjkzMnww&ixlib=rb-4.1.0',
        page: 'https://unsplash.com/photos/person-wearing-terracotta-button-down-dress-6_LidIGnJqU',
        photographer: 'engin akyurt',
        photographerUrl: 'https://unsplash.com/@enginakyurt',
        downloadLocation:
          'https://api.unsplash.com/photos/6_LidIGnJqU/download?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8M3x8bGluZW4lMjBzaGlydCUyMGRyZXNzfGVufDF8fHx8MTc5NDc1MjkzMnww',
      },
    ],
  },
  {
    ref: 6,
    name: 'Ankara Wrap Skirt',
    category: 'Women',
    description:
      'A high-waisted wrap skirt in Ankara, finished with a tie at the side.',
    price: 32000,
    sizes: ['S', 'M', 'L', 'XL'],
    sizePrices: null,
    where: 'both',
    photos: [
      {
        colour: 'Sunburst',
        url: 'https://images.unsplash.com/photo-1523824921871-d6f1a15151f1?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8MXx8YWZyaWNhbiUyMHByaW50JTIwdG9wJTIwd29tYW58ZW58MXx8fHwxNzk0NzUyOTMyfDA&ixlib=rb-4.1.0',
        page: 'https://unsplash.com/photos/woman-wearing-black-shirt-standing-in-front-of-red-wall-f6HbVnGtNnY',
        photographer: 'Leon ellDOT',
        photographerUrl: 'https://unsplash.com/@elldotphotography',
        downloadLocation:
          'https://api.unsplash.com/photos/f6HbVnGtNnY/download?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8MXx8YWZyaWNhbiUyMHByaW50JTIwdG9wJTIwd29tYW58ZW58MXx8fHwxNzk0NzUyOTMyfDA',
      },
    ],
  },
  {
    ref: 7,
    name: 'Linen Trousers',
    category: 'Women',
    description:
      'Relaxed linen trousers with an elasticated waist and side pockets.',
    price: 38000,
    sizes: ['XS', 'S', 'M', 'L', 'XL'],
    sizePrices: null,
    where: 'both',
    photos: [
      {
        colour: 'Mustard',
        url: 'https://images.unsplash.com/photo-1789110520143-9f54f069b43f?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8MXx8d2lkZSUyMGxlZyUyMGxpbmVuJTIwdHJvdXNlcnN8ZW58MXx8fHwxNzk0NzUyOTMzfDA&ixlib=rb-4.1.0',
        page: 'https://unsplash.com/photos/mustard-yellow-linen-pants-with-sneakers-Em18LEpabs4',
        photographer: 'engin akyurt',
        photographerUrl: 'https://unsplash.com/@enginakyurt',
        downloadLocation:
          'https://api.unsplash.com/photos/Em18LEpabs4/download?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8MXx8d2lkZSUyMGxlZyUyMGxpbmVuJTIwdHJvdXNlcnN8ZW58MXx8fHwxNzk0NzUyOTMzfDA',
      },
      {
        colour: 'Mint',
        url: 'https://images.unsplash.com/photo-1789110520410-4fce7246f844?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8Mnx8d2lkZSUyMGxlZyUyMGxpbmVuJTIwdHJvdXNlcnN8ZW58MXx8fHwxNzk0NzUyOTMzfDA&ixlib=rb-4.1.0',
        page: 'https://unsplash.com/photos/person-wearing-light-green-cropped-trousers-3WDPbgyV1ec',
        photographer: 'engin akyurt',
        photographerUrl: 'https://unsplash.com/@enginakyurt',
        downloadLocation:
          'https://api.unsplash.com/photos/3WDPbgyV1ec/download?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8Mnx8d2lkZSUyMGxlZyUyMGxpbmVuJTIwdHJvdXNlcnN8ZW58MXx8fHwxNzk0NzUyOTMzfDA',
      },
      {
        colour: 'Mocha',
        url: 'https://images.unsplash.com/photo-1789110520148-bb52ba37759b?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8M3x8d2lkZSUyMGxlZyUyMGxpbmVuJTIwdHJvdXNlcnN8ZW58MXx8fHwxNzk0NzUyOTMzfDA&ixlib=rb-4.1.0',
        page: 'https://unsplash.com/photos/brown-linen-trousers-with-drawstring-waist-bFCroqT-RO8',
        photographer: 'engin akyurt',
        photographerUrl: 'https://unsplash.com/@enginakyurt',
        downloadLocation:
          'https://api.unsplash.com/photos/bFCroqT-RO8/download?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8M3x8d2lkZSUyMGxlZyUyMGxpbmVuJTIwdHJvdXNlcnN8ZW58MXx8fHwxNzk0NzUyOTMzfDA',
      },
      {
        colour: 'Red',
        url: 'https://images.unsplash.com/photo-1789110854331-6d3cabfef781?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8Nnx8d2lkZSUyMGxlZyUyMGxpbmVuJTIwdHJvdXNlcnN8ZW58MXx8fHwxNzk0NzUyOTMzfDA&ixlib=rb-4.1.0',
        page: 'https://unsplash.com/photos/person-wearing-red-linen-trousers-rTG-AwMj08o',
        photographer: 'engin akyurt',
        photographerUrl: 'https://unsplash.com/@enginakyurt',
        downloadLocation:
          'https://api.unsplash.com/photos/rTG-AwMj08o/download?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8Nnx8d2lkZSUyMGxlZyUyMGxpbmVuJTIwdHJvdXNlcnN8ZW58MXx8fHwxNzk0NzUyOTMzfDA',
      },
    ],
  },
  {
    ref: 8,
    name: 'Bubu Kaftan',
    category: 'Women',
    description:
      'An oversized bubu with wide sleeves: breezy, generous and elegant.',
    price: 60000,
    sizes: ['One size'],
    sizePrices: null,
    where: 'both',
    photos: [
      {
        colour: 'Sky Blue',
        url: 'https://images.unsplash.com/photo-1787779350771-a4253704dcad?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8Mnx8Ym91Ym91JTIwZHJlc3N8ZW58MXx8fHwxNzk0NzUyOTMzfDA&ixlib=rb-4.1.0',
        page: 'https://unsplash.com/photos/woman-in-blue-kaftan-in-lagos-J8vLHjBMhJU',
        photographer: 'Ben Iwara',
        photographerUrl: 'https://unsplash.com/@1hundredimages',
        downloadLocation:
          'https://api.unsplash.com/photos/J8vLHjBMhJU/download?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8Mnx8Ym91Ym91JTIwZHJlc3N8ZW58MXx8fHwxNzk0NzUyOTMzfDA',
      },
      {
        colour: 'Indigo Print',
        url: 'https://images.unsplash.com/photo-1784854492511-86d666c1b3b3?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8Nnx8Ym91Ym91JTIwZHJlc3N8ZW58MXx8fHwxNzk0NzUyOTMzfDA&ixlib=rb-4.1.0',
        page: 'https://unsplash.com/photos/woman-in-blue-floral-kaftan-and-headscarf-smiles-I6J3RZtgV04',
        photographer: 'McFollis',
        photographerUrl: 'https://unsplash.com/@thisismcfollis',
        downloadLocation:
          'https://api.unsplash.com/photos/I6J3RZtgV04/download?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8Nnx8Ym91Ym91JTIwZHJlc3N8ZW58MXx8fHwxNzk0NzUyOTMzfDA',
      },
    ],
  },
  {
    ref: 9,
    name: 'Pleated Maxi Skirt',
    category: 'Women',
    description: 'A sunray-pleated maxi skirt that swings as you walk.',
    price: 42000,
    sizes: ['S', 'M', 'L'],
    sizePrices: null,
    where: 'both',
    photos: [
      {
        colour: 'Ivory',
        url: 'https://images.unsplash.com/photo-1762342666147-97027524c876?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8Mnx8cGxlYXRlZCUyMG1heGklMjBza2lydHxlbnwxfHx8fDE3OTQ3NTI5MzN8MA&ixlib=rb-4.1.0',
        page: 'https://unsplash.com/photos/woman-in-black-top-and-white-skirt-by-water-DOjc05Z9zeA',
        photographer: 'Zulfugar Karimov',
        photographerUrl: 'https://unsplash.com/@zulfugarkarimov',
        downloadLocation:
          'https://api.unsplash.com/photos/DOjc05Z9zeA/download?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8Mnx8cGxlYXRlZCUyMG1heGklMjBza2lydHxlbnwxfHx8fDE3OTQ3NTI5MzN8MA',
      },
    ],
  },
  {
    ref: 10,
    name: 'Ankara Mermaid Gown',
    category: 'Women',
    description:
      'A fitted Ankara mermaid gown for weddings and big nights. Made to order in 10 days.',
    price: 145000,
    sizes: ['S', 'M', 'L'],
    sizePrices: null,
    where: 'ikeja',
    photos: [
      {
        colour: 'Purple Print',
        url: 'https://images.unsplash.com/photo-1601653233006-5c9fd30eab12?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8Nnx8YWZyaWNhbiUyMHByaW50JTIwZ293bnxlbnwxfHx8fDE3OTQ3NTI5MzR8MA&ixlib=rb-4.1.0',
        page: 'https://unsplash.com/photos/woman-in-blue-and-brown-sleeveless-dress-1vBexPeDD3o',
        photographer: 'Hush Naidoo Jade Photography',
        photographerUrl: 'https://unsplash.com/@hush52',
        downloadLocation:
          'https://api.unsplash.com/photos/1vBexPeDD3o/download?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8Nnx8YWZyaWNhbiUyMHByaW50JTIwZ293bnxlbnwxfHx8fDE3OTQ3NTI5MzR8MA',
      },
    ],
  },
  {
    ref: 11,
    name: 'Aso-Oke Gele',
    category: 'Women',
    description: 'Hand-woven aso-oke gele, pre-shaped so it ties in minutes.',
    price: 25000,
    sizes: ['One size'],
    sizePrices: null,
    where: 'both',
    photos: [
      {
        colour: 'Teal',
        url: 'https://images.unsplash.com/photo-1681597107084-0d7f22e3225d?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8M3x8Z2VsZSUyMGhlYWR3cmFwfGVufDF8fHx8MTc5NDc1MjkzNHww&ixlib=rb-4.1.0',
        page: 'https://unsplash.com/photos/a-woman-with-a-blue-turban-on-her-head-rhTbZeJUv1o',
        photographer: 'Divine Effiong',
        photographerUrl: 'https://unsplash.com/@iamdivineeffiong',
        downloadLocation:
          'https://api.unsplash.com/photos/rhTbZeJUv1o/download?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8M3x8Z2VsZSUyMGhlYWR3cmFwfGVufDF8fHx8MTc5NDc1MjkzNHww',
      },
      {
        colour: 'Ruby',
        url: 'https://images.unsplash.com/photo-1625311451171-7a009727f694?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8NHx8Z2VsZSUyMGhlYWR3cmFwfGVufDF8fHx8MTc5NDc1MjkzNHww&ixlib=rb-4.1.0',
        page: 'https://unsplash.com/photos/a-woman-wearing-a-red-turban-with-pearls-on-it-zlLS2mHbPcU',
        photographer: 'Divine Effiong',
        photographerUrl: 'https://unsplash.com/@iamdivineeffiong',
        downloadLocation:
          'https://api.unsplash.com/photos/zlLS2mHbPcU/download?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8NHx8Z2VsZSUyMGhlYWR3cmFwfGVufDF8fHx8MTc5NDc1MjkzNHww',
      },
      {
        colour: 'Olive',
        url: 'https://images.unsplash.com/photo-1788035962644-6a783701ac92?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8OHx8Z2VsZSUyMGhlYWR3cmFwfGVufDF8fHx8MTc5NDc1MjkzNHww&ixlib=rb-4.1.0',
        page: 'https://unsplash.com/photos/woman-in-green-gele-and-dress-rReQDCims00',
        photographer: 'McFollis',
        photographerUrl: 'https://unsplash.com/@thisismcfollis',
        downloadLocation:
          'https://api.unsplash.com/photos/rReQDCims00/download?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8OHx8Z2VsZSUyMGhlYWR3cmFwfGVufDF8fHx8MTc5NDc1MjkzNHww',
      },
    ],
  },
  {
    ref: 12,
    name: 'Ìtura Logo Tee',
    category: 'Women',
    description:
      'Our heavyweight cotton tee with a small Ìtura logo on the chest.',
    price: 15000,
    sizes: ['S', 'M', 'L', 'XL', 'XXL'],
    sizePrices: null,
    where: 'both',
    photos: [
      {
        colour: 'White',
        url: 'https://images.unsplash.com/photo-1778671394516-8270eac13c42?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8NXx8cGxhaW4lMjB0LXNoaXJ0JTIwZmxhdCUyMGxheXxlbnwxfHx8fDE3OTQ3NTI5MzV8MA&ixlib=rb-4.1.0',
        page: 'https://unsplash.com/photos/a-plain-white-t-shirt-hangs-on-a-wooden-hanger-8ACmRoleM24',
        photographer: 'Avtar Singh',
        photographerUrl: 'https://unsplash.com/@avtar9w',
        downloadLocation:
          'https://api.unsplash.com/photos/8ACmRoleM24/download?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8NXx8cGxhaW4lMjB0LXNoaXJ0JTIwZmxhdCUyMGxheXxlbnwxfHx8fDE3OTQ3NTI5MzV8MA',
      },
      {
        colour: 'Black',
        url: 'https://images.unsplash.com/photo-1759572095384-1a7e646d0d4f?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8NHx8cGxhaW4lMjB0LXNoaXJ0JTIwZmxhdCUyMGxheXxlbnwxfHx8fDE3OTQ3NTI5MzV8MA&ixlib=rb-4.1.0',
        page: 'https://unsplash.com/photos/two-t-shirts-black-and-light-green-with-cotton-sprigs-EFCpLBQbxIU',
        photographer: 'tian dayong',
        photographerUrl: 'https://unsplash.com/@tonnnyj',
        downloadLocation:
          'https://api.unsplash.com/photos/EFCpLBQbxIU/download?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8NHx8cGxhaW4lMjB0LXNoaXJ0JTIwZmxhdCUyMGxheXxlbnwxfHx8fDE3OTQ3NTI5MzV8MA',
      },
    ],
  },
  {
    ref: 13,
    name: 'Senator Kaftan',
    category: 'Men',
    description:
      'A two-piece senator kaftan with matching trousers and fine embroidery.',
    price: 110000,
    sizes: ['M', 'L', 'XL', 'XXL'],
    sizePrices: null,
    where: 'both',
    photos: [
      {
        colour: 'Plum',
        url: 'https://images.unsplash.com/photo-1645395375692-502558949baa?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8NHx8bmlnZXJpYW4lMjBtYW4lMjBrYWZ0YW58ZW58MXx8fHwxNzk0NzUyOTM1fDA&ixlib=rb-4.1.0',
        page: 'https://unsplash.com/photos/a-man-in-a-purple-shirt-standing-with-his-arms-crossed-C4yxumSTemY',
        photographer: 'lanre tobi',
        photographerUrl: 'https://unsplash.com/@lanretobi',
        downloadLocation:
          'https://api.unsplash.com/photos/C4yxumSTemY/download?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8NHx8bmlnZXJpYW4lMjBtYW4lMjBrYWZ0YW58ZW58MXx8fHwxNzk0NzUyOTM1fDA',
      },
      {
        colour: 'Sky',
        url: 'https://images.unsplash.com/photo-1620932934121-64b011924f08?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8Mnx8bmlnZXJpYW4lMjBtYW4lMjBrYWZ0YW58ZW58MXx8fHwxNzk0NzUyOTM1fDA&ixlib=rb-4.1.0',
        page: 'https://unsplash.com/photos/man-in-white-long-sleeve-shirt-wearing-black-framed-eyeglasses-gPT2JJdMnag',
        photographer: 'Shedrack Salami',
        photographerUrl: 'https://unsplash.com/@xtrovarts',
        downloadLocation:
          'https://api.unsplash.com/photos/gPT2JJdMnag/download?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8Mnx8bmlnZXJpYW4lMjBtYW4lMjBrYWZ0YW58ZW58MXx8fHwxNzk0NzUyOTM1fDA',
      },
      {
        colour: 'Charcoal',
        url: 'https://images.unsplash.com/photo-1684337273666-1ec3215c76e8?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8NXx8bmlnZXJpYW4lMjBtYW4lMjBrYWZ0YW58ZW58MXx8fHwxNzk0NzUyOTM1fDA&ixlib=rb-4.1.0',
        page: 'https://unsplash.com/photos/a-man-in-a-black-and-grey-outfit-with-his-hands-out-7PxveE1Kh5M',
        photographer: 'Micheal Ogungbe',
        photographerUrl: 'https://unsplash.com/@micheal632',
        downloadLocation:
          'https://api.unsplash.com/photos/7PxveE1Kh5M/download?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8NXx8bmlnZXJpYW4lMjBtYW4lMjBrYWZ0YW58ZW58MXx8fHwxNzk0NzUyOTM1fDA',
      },
    ],
  },
  {
    ref: 14,
    name: 'Palm Print Shirt',
    category: 'Men',
    description:
      'A short-sleeve camp-collar shirt in a palm print. Light and breathable.',
    price: 35000,
    sizes: ['S', 'M', 'L', 'XL', 'XXL'],
    sizePrices: null,
    where: 'both',
    photos: [
      {
        colour: 'Palm Print',
        url: 'https://images.unsplash.com/photo-1776435303041-6aa933ddfacc?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8MXx8YWZyaWNhbiUyMHByaW50JTIwc2hpcnQlMjBtYW58ZW58MXx8fHwxNzk0NzUyOTM2fDA&ixlib=rb-4.1.0',
        page: 'https://unsplash.com/photos/young-man-wearing-a-seashell-necklace-and-patterned-shirt-woEPutkpIpY',
        photographer: 'Sweder Breet',
        photographerUrl: 'https://unsplash.com/@sweder_etc',
        downloadLocation:
          'https://api.unsplash.com/photos/woEPutkpIpY/download?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8MXx8YWZyaWNhbiUyMHByaW50JTIwc2hpcnQlMjBtYW58ZW58MXx8fHwxNzk0NzUyOTM2fDA',
      },
    ],
  },
  {
    ref: 15,
    name: 'Linen Band-Collar Shirt',
    category: 'Men',
    description: 'A band-collar shirt in washed linen, cut for Lagos heat.',
    price: 40000,
    sizes: ['S', 'M', 'L', 'XL', 'XXL'],
    sizePrices: null,
    where: 'both',
    photos: [
      {
        colour: 'Cream',
        url: 'https://images.unsplash.com/photo-1713881587420-113c1c43e28a?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8Mnx8bGluZW4lMjBzaGlydCUyMG1lbnxlbnwxfHx8fDE3OTQ3NTI5MzZ8MA&ixlib=rb-4.1.0',
        page: 'https://unsplash.com/photos/a-white-shirt-hanging-on-a-clothes-line-S4f4apZd-hA',
        photographer: 'tian dayong',
        photographerUrl: 'https://unsplash.com/@tonnnyj',
        downloadLocation:
          'https://api.unsplash.com/photos/S4f4apZd-hA/download?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8Mnx8bGluZW4lMjBzaGlydCUyMG1lbnxlbnwxfHx8fDE3OTQ3NTI5MzZ8MA',
      },
      {
        colour: 'Sky',
        url: 'https://images.unsplash.com/photo-1713881842156-3d9ef36418cc?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8M3x8bGluZW4lMjBzaGlydCUyMG1lbnxlbnwxfHx8fDE3OTQ3NTI5MzZ8MA&ixlib=rb-4.1.0',
        page: 'https://unsplash.com/photos/a-blue-shirt-hanging-on-a-clothes-line-SI7Hmk8MXQU',
        photographer: 'tian dayong',
        photographerUrl: 'https://unsplash.com/@tonnnyj',
        downloadLocation:
          'https://api.unsplash.com/photos/SI7Hmk8MXQU/download?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8M3x8bGluZW4lMjBzaGlydCUyMG1lbnxlbnwxfHx8fDE3OTQ3NTI5MzZ8MA',
      },
      {
        colour: 'Stone',
        url: 'https://images.unsplash.com/photo-1693443688057-85f57b872a3c?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8NHx8bGluZW4lMjBzaGlydCUyMG1lbnxlbnwxfHx8fDE3OTQ3NTI5MzZ8MA&ixlib=rb-4.1.0',
        page: 'https://unsplash.com/photos/a-t-shirt-hanging-on-a-clothes-line-maHb1ki_X3o',
        photographer: 'tian dayong',
        photographerUrl: 'https://unsplash.com/@tonnnyj',
        downloadLocation:
          'https://api.unsplash.com/photos/maHb1ki_X3o/download?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8NHx8bGluZW4lMjBzaGlydCUyMG1lbnxlbnwxfHx8fDE3OTQ3NTI5MzZ8MA',
      },
    ],
  },
  {
    ref: 16,
    name: 'Agbada',
    category: 'Men',
    description:
      'A three-piece agbada for weddings and owambe. Made to order in two weeks.',
    price: 240000,
    sizes: ['M', 'L', 'XL', 'XXL'],
    sizePrices: null,
    where: 'ikeja',
    photos: [
      {
        colour: 'White',
        url: 'https://images.unsplash.com/photo-1687952622898-4e9514a710d5?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8Mnx8YWdiYWRhfGVufDF8fHx8MTc5NDc1MjkzN3ww&ixlib=rb-4.1.0',
        page: 'https://unsplash.com/photos/a-man-wearing-a-red-hat-and-sunglasses-standing-in-front-of-a-car-mCt8hjAlNck',
        photographer: 'Tunde Buremo',
        photographerUrl: 'https://unsplash.com/@tundeburemo',
        downloadLocation:
          'https://api.unsplash.com/photos/mCt8hjAlNck/download?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8Mnx8YWdiYWRhfGVufDF8fHx8MTc5NDc1MjkzN3ww',
      },
    ],
  },
  {
    ref: 17,
    name: 'Kente Print Jacket',
    category: 'Men',
    description: 'A cropped jacket in kente-inspired print with ribbed cuffs.',
    price: 78000,
    sizes: ['S', 'M', 'L', 'XL'],
    sizePrices: null,
    where: 'both',
    photos: [
      {
        colour: 'Kente',
        url: 'https://images.unsplash.com/photo-1602794837437-89ab353d5b4a?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8NXx8YWZyaWNhbiUyMHByaW50JTIwamFja2V0fGVufDF8fHx8MTc5NDc1MjkzN3ww&ixlib=rb-4.1.0',
        page: 'https://unsplash.com/photos/woman-in-yellow-and-black-jacket-wearing-sunglasses-ayucv5jeS_0',
        photographer: 'Amani Nation',
        photographerUrl: 'https://unsplash.com/@amani_nation',
        downloadLocation:
          'https://api.unsplash.com/photos/ayucv5jeS_0/download?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8NXx8YWZyaWNhbiUyMHByaW50JTIwamFja2V0fGVufDF8fHx8MTc5NDc1MjkzN3ww',
      },
    ],
  },
  {
    ref: 18,
    name: 'Pleated Trousers',
    category: 'Men',
    description:
      'Pleated trousers with a tapered leg in breathable cotton twill.',
    price: 45000,
    sizes: ['30', '32', '34', '36', '38'],
    sizePrices: null,
    where: 'both',
    photos: [
      {
        colour: 'Khaki',
        url: 'https://images.unsplash.com/photo-1619470148547-0adbfc64b595?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8NXx8bWVuJTIwdGFpbG9yZWQlMjB0cm91c2Vyc3xlbnwxfHx8fDE3OTQ3NTI5Mzd8MA&ixlib=rb-4.1.0',
        page: 'https://unsplash.com/photos/person-in-blue-long-sleeve-shirt-and-beige-skirt-xbZdXJ4MFzg',
        photographer: 'Vlady Nykulyak',
        photographerUrl: 'https://unsplash.com/@vlad_nyk95',
        downloadLocation:
          'https://api.unsplash.com/photos/xbZdXJ4MFzg/download?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8NXx8bWVuJTIwdGFpbG9yZWQlMjB0cm91c2Vyc3xlbnwxfHx8fDE3OTQ3NTI5Mzd8MA',
      },
    ],
  },
  {
    ref: 19,
    name: 'Shirt & Shorts Set',
    category: 'Men',
    description:
      'A matching linen shirt and shorts set for weekends and travel.',
    price: 48000,
    sizes: ['M', 'L', 'XL', 'XXL'],
    sizePrices: null,
    where: 'both',
    photos: [
      {
        colour: 'Cream',
        url: 'https://images.unsplash.com/photo-1738680482082-4defacddf94b?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8M3x8bWVuJTIwc2hpcnQlMjBhbmQlMjBzaG9ydHMlMjBzZXR8ZW58MXx8fHwxNzk0NzUyOTM4fDA&ixlib=rb-4.1.0',
        page: 'https://unsplash.com/photos/two-men-sitting-on-stools-in-front-of-a-white-background-6yP1Yze0zkM',
        photographer: 'Christian Agbede',
        photographerUrl: 'https://unsplash.com/@chriscreations__',
        downloadLocation:
          'https://api.unsplash.com/photos/6yP1Yze0zkM/download?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8M3x8bWVuJTIwc2hpcnQlMjBhbmQlMjBzaG9ydHMlMjBzZXR8ZW58MXx8fHwxNzk0NzUyOTM4fDA',
      },
    ],
  },
  {
    ref: 20,
    name: 'Knit Polo',
    category: 'Men',
    description:
      'A knitted polo with a soft collar, smart enough for the office.',
    price: 22000,
    sizes: ['S', 'M', 'L', 'XL', 'XXL'],
    sizePrices: null,
    where: 'both',
    photos: [
      {
        colour: 'Charcoal',
        url: 'https://images.unsplash.com/photo-1761896904104-334cad0f5d3b?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8M3x8cG9sbyUyMHNoaXJ0JTIwZmxhdCUyMGxheXxlbnwxfHx8fDE3OTQ3NTI5Mzh8MA&ixlib=rb-4.1.0',
        page: 'https://unsplash.com/photos/flat-lay-of-mens-accessories-and-clothing-DMUFAvIh6aE',
        photographer: 'Vooglam Eyewear',
        photographerUrl: 'https://unsplash.com/@vooglam_official',
        downloadLocation:
          'https://api.unsplash.com/photos/DMUFAvIh6aE/download?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8M3x8cG9sbyUyMHNoaXJ0JTIwZmxhdCUyMGxheXxlbnwxfHx8fDE3OTQ3NTI5Mzh8MA',
      },
      {
        colour: 'Mocha',
        url: 'https://images.unsplash.com/photo-1761896898277-5141377f2a12?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8Nnx8cG9sbyUyMHNoaXJ0JTIwZmxhdCUyMGxheXxlbnwxfHx8fDE3OTQ3NTI5Mzh8MA&ixlib=rb-4.1.0',
        page: 'https://unsplash.com/photos/striped-shirt-with-embroidered-flowers-glasses-and-loafers-4khDsX0IQ98',
        photographer: 'Vooglam Eyewear',
        photographerUrl: 'https://unsplash.com/@vooglam_official',
        downloadLocation:
          'https://api.unsplash.com/photos/4khDsX0IQ98/download?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8Nnx8cG9sbyUyMHNoaXJ0JTIwZmxhdCUyMGxheXxlbnwxfHx8fDE3OTQ3NTI5Mzh8MA',
      },
    ],
  },
  {
    ref: 21,
    name: 'Kufi Cap',
    category: 'Men',
    description: 'A classic kufi cap, hand-finished.',
    price: 12000,
    sizes: ['One size'],
    sizePrices: null,
    where: 'both',
    photos: [
      {
        colour: 'Black & White',
        url: 'https://images.unsplash.com/photo-1782237319321-bac65528d4a5?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8MXx8a3VmaSUyMGNhcHxlbnwxfHx8fDE3OTQ3NTI5Mzl8MA&ixlib=rb-4.1.0',
        page: 'https://unsplash.com/photos/many-traditional-embroidered-skullcaps-displayed-in-black-and-white-3druzBrgR6k',
        photographer: 'MOHD FADZILLAH SULAIMAN',
        photographerUrl: 'https://unsplash.com/@duaenamkosonglima',
        downloadLocation:
          'https://api.unsplash.com/photos/3druzBrgR6k/download?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8MXx8a3VmaSUyMGNhcHxlbnwxfHx8fDE3OTQ3NTI5Mzl8MA',
      },
    ],
  },
  {
    ref: 22,
    name: 'Satin Pyjama Set',
    category: 'Loungewear',
    description:
      'A satin pyjama set with piped trim: shirt and full-length trousers.',
    price: 34000,
    sizes: ['XS', 'S', 'M', 'L', 'XL'],
    sizePrices: null,
    where: 'both',
    photos: [
      {
        colour: 'Powder Blue',
        url: 'https://images.unsplash.com/photo-1768696082915-bdc6774f94c7?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8MXx8c2F0aW4lMjBwYWphbWFzfGVufDF8fHx8MTc5NDc1MjkzOXww&ixlib=rb-4.1.0',
        page: 'https://unsplash.com/photos/light-blue-pajamas-with-white-trim-hanging-on-rack-QQ9xc9_TrPc',
        photographer: 'otabek xatipov',
        photographerUrl: 'https://unsplash.com/@arrogant_7007',
        downloadLocation:
          'https://api.unsplash.com/photos/QQ9xc9_TrPc/download?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8MXx8c2F0aW4lMjBwYWphbWFzfGVufDF8fHx8MTc5NDc1MjkzOXww',
      },
      {
        colour: 'Navy',
        url: 'https://images.unsplash.com/photo-1766056278944-ca0e4f49e61f?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8Nnx8c2F0aW4lMjBwYWphbWFzfGVufDF8fHx8MTc5NDc1MjkzOXww&ixlib=rb-4.1.0',
        page: 'https://unsplash.com/photos/woman-wearing-navy-blue-silk-pajamas-with-white-trim-fy8i8q6o1G4',
        photographer: 'MANITO SILK',
        photographerUrl: 'https://unsplash.com/@manitosilk_official',
        downloadLocation:
          'https://api.unsplash.com/photos/fy8i8q6o1G4/download?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8Nnx8c2F0aW4lMjBwYWphbWFzfGVufDF8fHx8MTc5NDc1MjkzOXww',
      },
    ],
  },
  {
    ref: 23,
    name: 'Striped Pyjama Set',
    category: 'Loungewear',
    description: 'A striped cotton pyjama set, soft from the first wash.',
    price: 30000,
    sizes: ['XS', 'S', 'M', 'L', 'XL'],
    sizePrices: null,
    where: 'both',
    photos: [
      {
        colour: 'Stone Stripe',
        url: 'https://images.unsplash.com/photo-1766056278967-c0646b1bfd67?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8MXx8c3RyaXBlZCUyMHBhamFtYXN8ZW58MXx8fHwxNzk0NzUyOTQwfDA&ixlib=rb-4.1.0',
        page: 'https://unsplash.com/photos/young-woman-wearing-striped-pajamas-indoors-RDyCESInzsI',
        photographer: 'MANITO SILK',
        photographerUrl: 'https://unsplash.com/@manitosilk_official',
        downloadLocation:
          'https://api.unsplash.com/photos/RDyCESInzsI/download?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8MXx8c3RyaXBlZCUyMHBhamFtYXN8ZW58MXx8fHwxNzk0NzUyOTQwfDA',
      },
    ],
  },
  {
    ref: 24,
    name: 'Waffle Robe',
    category: 'Loungewear',
    description: 'A waffle-weave cotton robe, light enough for warm nights.',
    price: 35000,
    sizes: ['S/M', 'L/XL'],
    sizePrices: null,
    where: 'both',
    photos: [
      {
        colour: 'White',
        url: 'https://images.unsplash.com/photo-1661023178485-95a0654b62aa?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8M3x8YmF0aHJvYmV8ZW58MXx8fHwxNzk0NzUyOTQwfDA&ixlib=rb-4.1.0',
        page: 'https://unsplash.com/photos/a-pair-of-white-dresses-LUrZifUu_gU',
        photographer: 'Vije Vijendranath',
        photographerUrl: 'https://unsplash.com/@vijev',
        downloadLocation:
          'https://api.unsplash.com/photos/LUrZifUu_gU/download?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8M3x8YmF0aHJvYmV8ZW58MXx8fHwxNzk0NzUyOTQwfDA',
      },
    ],
  },
  {
    ref: 25,
    name: 'Hand-Dyed Adire Fabric (per yard)',
    category: 'Home',
    description: 'Hand-dyed adire cotton from Abeokuta, sold by the yard.',
    price: 8500,
    sizes: null,
    sizePrices: null,
    where: 'both',
    photos: [
      {
        colour: 'Indigo',
        url: 'https://images.unsplash.com/photo-1661920405151-96ca96306642?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8OHx8aW5kaWdvJTIwZHllZCUyMGZhYnJpY3xlbnwxfHx8fDE3OTQ3NTI5NDB8MA&ixlib=rb-4.1.0',
        page: 'https://unsplash.com/photos/a-blue-and-white-shirt-I_bTIK7idBw',
        photographer: 'Richard Stachmann',
        photographerUrl: 'https://unsplash.com/@stachmann',
        downloadLocation:
          'https://api.unsplash.com/photos/I_bTIK7idBw/download?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8OHx8aW5kaWdvJTIwZHllZCUyMGZhYnJpY3xlbnwxfHx8fDE3OTQ3NTI5NDB8MA',
      },
    ],
  },
  {
    ref: 26,
    name: 'Leather Slides',
    category: 'Loungewear',
    description: 'Leather slides with a cushioned footbed.',
    price: 18000,
    sizes: ['37', '38', '39', '40', '41', '42', '43', '44', '45'],
    sizePrices: null,
    where: 'both',
    photos: [
      {
        colour: 'Black',
        url: 'https://images.unsplash.com/photo-1793993534085-5d1ecbf1647a?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8NXx8bGVhdGhlciUyMHNsaWRlcyUyMHNhbmRhbHN8ZW58MXx8fHwxNzk0NzUyOTQxfDA&ixlib=rb-4.1.0',
        page: 'https://unsplash.com/photos/black-rubber-slide-sandals--kHcPoLsEMY',
        photographer: 'Ghavam Cheraghali',
        photographerUrl: 'https://unsplash.com/@ghavix',
        downloadLocation:
          'https://api.unsplash.com/photos/-kHcPoLsEMY/download?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8NXx8bGVhdGhlciUyMHNsaWRlcyUyMHNhbmRhbHN8ZW58MXx8fHwxNzk0NzUyOTQxfDA',
      },
      {
        colour: 'Tan',
        url: 'https://images.unsplash.com/photo-1613662632164-7f2b081a5b46?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8NHx8bGVhdGhlciUyMHNsaWRlcyUyMHNhbmRhbHN8ZW58MXx8fHwxNzk0NzUyOTQxfDA&ixlib=rb-4.1.0',
        page: 'https://unsplash.com/photos/brown-leather-sandals-on-white-surface-b_k6k7McqcE',
        photographer: 'Wander Fleur',
        photographerUrl: 'https://unsplash.com/@wanderfleur',
        downloadLocation:
          'https://api.unsplash.com/photos/b_k6k7McqcE/download?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8NHx8bGVhdGhlciUyMHNsaWRlcyUyMHNhbmRhbHN8ZW58MXx8fHwxNzk0NzUyOTQxfDA',
      },
    ],
  },
  {
    ref: 27,
    name: 'Silk Bonnet',
    category: 'Loungewear',
    description:
      'A double-layer silk bonnet with a soft band: braids, curls and silk presses stay smooth overnight.',
    price: 8500,
    sizes: ['One size'],
    sizePrices: null,
    where: 'both',
    photos: [
      {
        colour: 'Fuchsia',
        url: 'https://images.unsplash.com/photo-1706120475559-119ef9294109?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8MXx8c2F0aW4lMjBoYWlyJTIwYm9ubmV0fGVufDF8fHx8MTc5NDc3MTI5M3ww&ixlib=rb-4.1.0',
        page: 'https://unsplash.com/photos/a-woman-with-a-pink-hat-on-her-head-X_ltpYHMnUU',
        photographer: 'Bryan Jesus De Los Santos Breton',
        photographerUrl: 'https://unsplash.com/@santosbreton90',
        downloadLocation:
          'https://api.unsplash.com/photos/X_ltpYHMnUU/download?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8MXx8c2F0aW4lMjBoYWlyJTIwYm9ubmV0fGVufDF8fHx8MTc5NDc3MTI5M3ww',
      },
    ],
  },
  {
    ref: 28,
    name: 'Woven Market Basket',
    category: 'Accessories',
    description: 'A hand-woven market basket with sturdy handles.',
    price: 28000,
    sizes: null,
    sizePrices: null,
    where: 'both',
    photos: [
      {
        colour: 'Natural',
        url: 'https://images.unsplash.com/photo-1722081346616-7f47909b8309?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8Mnx8cmFmZmlhJTIwYmFnfGVufDF8fHx8MTc5NDc1Mjk0Mnww&ixlib=rb-4.1.0',
        page: 'https://unsplash.com/photos/a-couple-of-baskets-hanging-from-a-ceiling-5dEiy7xiozM',
        photographer: 'Irewolede',
        photographerUrl: 'https://unsplash.com/@irewolede',
        downloadLocation:
          'https://api.unsplash.com/photos/5dEiy7xiozM/download?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8Mnx8cmFmZmlhJTIwYmFnfGVufDF8fHx8MTc5NDc1Mjk0Mnww',
      },
    ],
  },
  {
    ref: 29,
    name: 'Leather Crossbody Bag',
    category: 'Accessories',
    description: 'A compact leather crossbody with an adjustable strap.',
    price: 55000,
    sizes: null,
    sizePrices: null,
    where: 'both',
    photos: [
      {
        colour: 'Black',
        url: 'https://images.unsplash.com/photo-1620786514684-ff35b5aae55e?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8NXx8bGVhdGhlciUyMGNyb3NzYm9keSUyMGJhZ3xlbnwxfHx8fDE3OTQ3NTI5NDJ8MA&ixlib=rb-4.1.0',
        page: 'https://unsplash.com/photos/black-sling-bag-on-white-surface-LW2iqpHzr8Y',
        photographer: 'Maryam Nemati',
        photographerUrl: 'https://unsplash.com/@maryamnemati',
        downloadLocation:
          'https://api.unsplash.com/photos/LW2iqpHzr8Y/download?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8NXx8bGVhdGhlciUyMGNyb3NzYm9keSUyMGJhZ3xlbnwxfHx8fDE3OTQ3NTI5NDJ8MA',
      },
      {
        colour: 'Tan',
        url: 'https://images.unsplash.com/photo-1657603738389-951c374b740c?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8M3x8bGVhdGhlciUyMGNyb3NzYm9keSUyMGJhZ3xlbnwxfHx8fDE3OTQ3NTI5NDJ8MA&ixlib=rb-4.1.0',
        page: 'https://unsplash.com/photos/a-brown-leather-purse-hLwkfi3oPp0',
        photographer: 'Fauzan Fathullah',
        photographerUrl: 'https://unsplash.com/@fzfte',
        downloadLocation:
          'https://api.unsplash.com/photos/hLwkfi3oPp0/download?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8M3x8bGVhdGhlciUyMGNyb3NzYm9keSUyMGJhZ3xlbnwxfHx8fDE3OTQ3NTI5NDJ8MA',
      },
    ],
  },
  {
    ref: 30,
    name: 'Ankara Clutch',
    category: 'Accessories',
    description: 'A structured clutch in Ankara with a detachable chain.',
    price: 22000,
    sizes: null,
    sizePrices: null,
    where: 'both',
    photos: [
      {
        colour: 'Pink Print',
        url: 'https://images.unsplash.com/photo-1660695768053-af80309a7cfe?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8NHx8YWZyaWNhbiUyMHByaW50JTIwY2x1dGNoJTIwYmFnfGVufDF8fHx8MTc5NDc1Mjk0Mnww&ixlib=rb-4.1.0',
        page: 'https://unsplash.com/photos/a-black-and-yellow-purse-yTqMkFhscrE',
        photographer: 'Delight Dzansi',
        photographerUrl: 'https://unsplash.com/@alkebulanprints',
        downloadLocation:
          'https://api.unsplash.com/photos/yTqMkFhscrE/download?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8NHx8YWZyaWNhbiUyMHByaW50JTIwY2x1dGNoJTIwYmFnfGVufDF8fHx8MTc5NDc1Mjk0Mnww',
      },
      {
        colour: 'Sunset Print',
        url: 'https://images.unsplash.com/photo-1660370678274-42bdb518c294?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8M3x8YWZyaWNhbiUyMHByaW50JTIwY2x1dGNoJTIwYmFnfGVufDF8fHx8MTc5NDc1Mjk0Mnww&ixlib=rb-4.1.0',
        page: 'https://unsplash.com/photos/a-person-wearing-a-black-and-yellow-striped-shirt-and-black-and-white-striped-pants-sitting-on-a-white-zCvJdWKlytk',
        photographer: 'Delight Dzansi',
        photographerUrl: 'https://unsplash.com/@alkebulanprints',
        downloadLocation:
          'https://api.unsplash.com/photos/zCvJdWKlytk/download?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8M3x8YWZyaWNhbiUyMHByaW50JTIwY2x1dGNoJTIwYmFnfGVufDF8fHx8MTc5NDc1Mjk0Mnww',
      },
    ],
  },
  {
    ref: 31,
    name: 'Beaded Necklace',
    category: 'Accessories',
    description: 'A statement necklace of hand-strung glass beads.',
    price: 18000,
    sizes: null,
    sizePrices: null,
    where: 'both',
    photos: [
      {
        colour: 'Multicolour',
        url: 'https://images.unsplash.com/photo-1629481995102-ff98d306dd8a?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8Mnx8YmVhZGVkJTIwbmVja2xhY2V8ZW58MXx8fHwxNzk0NzUyOTQzfDA&ixlib=rb-4.1.0',
        page: 'https://unsplash.com/photos/red-green-and-yellow-beaded-necklace-_mwtWouyvc4',
        photographer: 'Townsend Walton',
        photographerUrl: 'https://unsplash.com/@twalton',
        downloadLocation:
          'https://api.unsplash.com/photos/_mwtWouyvc4/download?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8Mnx8YmVhZGVkJTIwbmVja2xhY2V8ZW58MXx8fHwxNzk0NzUyOTQzfDA',
      },
      {
        colour: 'Gold',
        url: 'https://images.unsplash.com/photo-1719862056552-b9de4f843beb?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8M3x8YmVhZGVkJTIwbmVja2xhY2V8ZW58MXx8fHwxNzk0NzUyOTQzfDA&ixlib=rb-4.1.0',
        page: 'https://unsplash.com/photos/beaded-necklace-with-gold-and-teal-accents-vpEiDfZVoGo',
        photographer: 'The Cleveland Museum of Art',
        photographerUrl: 'https://unsplash.com/@clevelandart',
        downloadLocation:
          'https://api.unsplash.com/photos/vpEiDfZVoGo/download?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8M3x8YmVhZGVkJTIwbmVja2xhY2V8ZW58MXx8fHwxNzk0NzUyOTQzfDA',
      },
    ],
  },
  {
    ref: 32,
    name: 'Leather Strap Sandals',
    category: 'Accessories',
    description: 'Leather strap sandals with a cushioned sole.',
    price: 25000,
    sizes: ['36', '37', '38', '39', '40', '41', '42'],
    sizePrices: null,
    where: 'both',
    photos: [
      {
        colour: 'Tan',
        url: 'https://images.unsplash.com/photo-1741783895531-ccc860eb946a?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8Nnx8bGVhdGhlciUyMGZsYXQlMjBzYW5kYWxzfGVufDF8fHx8MTc5NDc1Mjk0M3ww&ixlib=rb-4.1.0',
        page: 'https://unsplash.com/photos/a-stylish-sandal-sits-on-a-rock-in-water-fQ63HUDGgQ0',
        photographer: 'STONES and BONES',
        photographerUrl: 'https://unsplash.com/@stones_and_bones',
        downloadLocation:
          'https://api.unsplash.com/photos/fQ63HUDGgQ0/download?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8Nnx8bGVhdGhlciUyMGZsYXQlMjBzYW5kYWxzfGVufDF8fHx8MTc5NDc1Mjk0M3ww',
      },
    ],
  },
  {
    ref: 33,
    name: "Men's Palm Slippers",
    category: 'Accessories',
    description: 'Hand-stitched leather palm slippers.',
    price: 32000,
    sizes: ['40', '41', '42', '43', '44', '45', '46'],
    sizePrices: null,
    where: 'both',
    photos: [
      {
        colour: 'Brown',
        url: 'https://images.unsplash.com/photo-1628626126093-97c2c464ca5d?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8NXx8bWVuJTIwbGVhdGhlciUyMHNhbmRhbHN8ZW58MXx8fHwxNzk0NzUyOTQ0fDA&ixlib=rb-4.1.0',
        page: 'https://unsplash.com/photos/brown-and-black-flip-flops-o6-egTrK1_s',
        photographer: 'Ajibola Oki',
        photographerUrl: 'https://unsplash.com/@w_jibola',
        downloadLocation:
          'https://api.unsplash.com/photos/o6-egTrK1_s/download?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8NXx8bWVuJTIwbGVhdGhlciUyMHNhbmRhbHN8ZW58MXx8fHwxNzk0NzUyOTQ0fDA',
      },
      {
        colour: 'Black',
        url: 'https://images.unsplash.com/photo-1585120824848-8a5cd41493d2?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8MXx8bWVuJTIwbGVhdGhlciUyMHNhbmRhbHN8ZW58MXx8fHwxNzk0NzUyOTQ0fDA&ixlib=rb-4.1.0',
        page: 'https://unsplash.com/photos/black-and-brown-leather-sandals--JM9hYDw8iY',
        photographer: 'Kushagrta Roy',
        photographerUrl: 'https://unsplash.com/@kushagrta',
        downloadLocation:
          'https://api.unsplash.com/photos/-JM9hYDw8iY/download?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8MXx8bWVuJTIwbGVhdGhlciUyMHNhbmRhbHN8ZW58MXx8fHwxNzk0NzUyOTQ0fDA',
      },
    ],
  },
  {
    ref: 34,
    name: 'Tie-Dye Silk Scarf',
    category: 'Accessories',
    description: 'A light silk scarf, hand tie-dyed.',
    price: 9500,
    sizes: null,
    sizePrices: null,
    where: 'both',
    photos: [
      {
        colour: 'Pastel',
        url: 'https://images.unsplash.com/photo-1684974112678-68944637652c?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8NHx8dGllJTIwZHllJTIwc2NhcmZ8ZW58MXx8fHwxNzk0NzUyOTQ0fDA&ixlib=rb-4.1.0',
        page: 'https://unsplash.com/photos/a-woman-with-a-colorful-scarf-on-her-head-WOhchDuj_D0',
        photographer: 'Yichen Wang',
        photographerUrl: 'https://unsplash.com/@ycbrphotography',
        downloadLocation:
          'https://api.unsplash.com/photos/WOhchDuj_D0/download?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8NHx8dGllJTIwZHllJTIwc2NhcmZ8ZW58MXx8fHwxNzk0NzUyOTQ0fDA',
      },
    ],
  },
  {
    ref: 35,
    name: 'Cotton Sateen Duvet Cover Set',
    category: 'Home',
    description: 'A cotton sateen duvet cover with two pillowcases.',
    price: 75000,
    sizes: ['Double', 'King', 'Super King'],
    sizePrices: {
      Double: 65000,
      King: 75000,
      'Super King': 85000,
    },
    where: 'ikeja',
    photos: [
      {
        colour: 'White',
        url: 'https://images.unsplash.com/photo-1698746044395-85beb2b04522?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8N3x8d2hpdGUlMjBiZWRkaW5nJTIwYmVkfGVufDF8fHx8MTc5NDc1Mjk0NXww&ixlib=rb-4.1.0',
        page: 'https://unsplash.com/photos/a-bed-with-a-white-comforter-and-pillows-dJkL-w-grqA',
        photographer: 'byMATTER MADE BETTER',
        photographerUrl: 'https://unsplash.com/@bymatter',
        downloadLocation:
          'https://api.unsplash.com/photos/dJkL-w-grqA/download?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8N3x8d2hpdGUlMjBiZWRkaW5nJTIwYmVkfGVufDF8fHx8MTc5NDc1Mjk0NXww',
      },
    ],
  },
  {
    ref: 36,
    name: 'Duvet Insert',
    category: 'Home',
    description: 'A lightweight duvet insert for warm nights.',
    price: 65000,
    sizes: ['Double', 'King', 'Super King'],
    sizePrices: {
      Double: 55000,
      King: 65000,
      'Super King': 75000,
    },
    where: 'ikeja',
    photos: [
      {
        colour: 'White',
        url: 'https://images.unsplash.com/photo-1684841566323-24a0a9961f19?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8MXx8ZHV2ZXR8ZW58MXx8fHwxNzk0NzUyOTQ1fDA&ixlib=rb-4.1.0',
        page: 'https://unsplash.com/photos/a-close-up-of-a-bed-with-a-white-comforter-Uut-whP-0Vg',
        photographer: 'engin akyurt',
        photographerUrl: 'https://unsplash.com/@enginakyurt',
        downloadLocation:
          'https://api.unsplash.com/photos/Uut-whP-0Vg/download?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8MXx8ZHV2ZXR8ZW58MXx8fHwxNzk0NzUyOTQ1fDA',
      },
    ],
  },
  {
    ref: 37,
    name: 'Ìtura Cotton Towel',
    category: 'Home',
    description: 'Thick cotton towels that stay soft wash after wash.',
    price: 12000,
    sizes: ['Hand', 'Bath', 'Bath sheet'],
    sizePrices: {
      Hand: 6000,
      Bath: 12000,
      'Bath sheet': 20000,
    },
    where: 'both',
    photos: [
      {
        colour: 'Forest',
        url: 'https://images.unsplash.com/photo-1574421233376-06f2ccf017f7?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8NHx8Zm9sZGVkJTIwdG93ZWxzfGVufDF8fHx8MTc5NDc1Mjk0NXww&ixlib=rb-4.1.0',
        page: 'https://unsplash.com/photos/folded-towels-near-potted-plants-BB3dR-N5Npg',
        photographer: 'Sven Mieke',
        photographerUrl: 'https://unsplash.com/@sxoxm',
        downloadLocation:
          'https://api.unsplash.com/photos/BB3dR-N5Npg/download?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8NHx8Zm9sZGVkJTIwdG93ZWxzfGVufDF8fHx8MTc5NDc1Mjk0NXww',
      },
      {
        colour: 'Grey',
        url: 'https://images.unsplash.com/photo-1638232928539-6e91c47ddec5?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8M3x8Zm9sZGVkJTIwdG93ZWxzfGVufDF8fHx8MTc5NDc1Mjk0NXww&ixlib=rb-4.1.0',
        page: 'https://unsplash.com/photos/a-gray-towel-folded-on-top-of-a-bed-46g2RzaaxJ0',
        photographer: 'MADEINEGYPT.CA',
        photographerUrl: 'https://unsplash.com/@egycan',
        downloadLocation:
          'https://api.unsplash.com/photos/46g2RzaaxJ0/download?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8M3x8Zm9sZGVkJTIwdG93ZWxzfGVufDF8fHx8MTc5NDc1Mjk0NXww',
      },
    ],
  },
  {
    ref: 38,
    name: 'Patterned Cushion Cover',
    category: 'Home',
    description:
      'A patterned cushion cover with a hidden zip. Insert not included.',
    price: 14000,
    sizes: null,
    sizePrices: null,
    where: 'both',
    photos: [
      {
        colour: 'Mixed',
        url: 'https://images.unsplash.com/photo-1575277340599-43db25b63b6f?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8Mnx8cGF0dGVybmVkJTIwY3VzaGlvbnxlbnwxfHx8fDE3OTQ3NTI5NDZ8MA&ixlib=rb-4.1.0',
        page: 'https://unsplash.com/photos/assorted-color-stack-of-pillows-xtgj-IiqsFI',
        photographer: 'Awesome Sauce Creative',
        photographerUrl: 'https://unsplash.com/@awesomesauce_creative',
        downloadLocation:
          'https://api.unsplash.com/photos/xtgj-IiqsFI/download?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8Mnx8cGF0dGVybmVkJTIwY3VzaGlvbnxlbnwxfHx8fDE3OTQ3NTI5NDZ8MA',
      },
    ],
  },
  {
    ref: 39,
    name: 'Woven Throw Blanket',
    category: 'Home',
    description: 'A soft woven throw for the sofa or the foot of the bed.',
    price: 32000,
    sizes: null,
    sizePrices: null,
    where: 'both',
    photos: [
      {
        colour: 'Mixed',
        url: 'https://images.unsplash.com/photo-1600369672770-985fd30004eb?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8MXx8d292ZW4lMjB0aHJvdyUyMGJsYW5rZXR8ZW58MXx8fHwxNzk0NzUyOTQ2fDA&ixlib=rb-4.1.0',
        page: 'https://unsplash.com/photos/white-and-blue-knit-textile-53BjYSxca5g',
        photographer: 'Jordan Bigelow',
        photographerUrl: 'https://unsplash.com/@jordanbigs',
        downloadLocation:
          'https://api.unsplash.com/photos/53BjYSxca5g/download?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8MXx8d292ZW4lMjB0aHJvdyUyMGJsYW5rZXR8ZW58MXx8fHwxNzk0NzUyOTQ2fDA',
      },
      {
        colour: 'Grey',
        url: 'https://images.unsplash.com/photo-1608158222851-af032106bca9?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8M3x8d292ZW4lMjB0aHJvdyUyMGJsYW5rZXR8ZW58MXx8fHwxNzk0NzUyOTQ2fDA&ixlib=rb-4.1.0',
        page: 'https://unsplash.com/photos/blue-and-white-knit-textile-XaGPw6cAv78',
        photographer: 'Susan Wilkinson',
        photographerUrl: 'https://unsplash.com/@susan_wilkinson',
        downloadLocation:
          'https://api.unsplash.com/photos/XaGPw6cAv78/download?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8M3x8d292ZW4lMjB0aHJvdyUyMGJsYW5rZXR8ZW58MXx8fHwxNzk0NzUyOTQ2fDA',
      },
    ],
  },
  {
    ref: 40,
    name: 'Striped Table Runner',
    category: 'Home',
    description: 'A striped table runner in woven cotton.',
    price: 15000,
    sizes: null,
    sizePrices: null,
    where: 'both',
    photos: [
      {
        colour: 'Natural Stripe',
        url: 'https://images.unsplash.com/photo-1533758497366-3282e96d8d80?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8M3x8dGFibGUlMjBydW5uZXJ8ZW58MXx8fHwxNzk0NzUyOTQ3fDA&ixlib=rb-4.1.0',
        page: 'https://unsplash.com/photos/glass-jar-near-clay-pot-with-plant-FrxSlhpIjbw',
        photographer: 'Olga Nayda',
        photographerUrl: 'https://unsplash.com/@olianayda',
        downloadLocation:
          'https://api.unsplash.com/photos/FrxSlhpIjbw/download?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8M3x8dGFibGUlMjBydW5uZXJ8ZW58MXx8fHwxNzk0NzUyOTQ3fDA',
      },
    ],
  },
  {
    ref: 41,
    name: 'Ceramic Dinner Plates, set of 4',
    category: 'Home',
    description: 'Four hand-glazed stoneware dinner plates.',
    price: 28000,
    sizes: null,
    sizePrices: null,
    where: 'ikeja',
    photos: [
      {
        colour: 'Terracotta',
        url: 'https://images.unsplash.com/photo-1604491928425-86c35b1d1649?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8MXx8dGVycmFjb3R0YSUyMGNlcmFtaWMlMjBwbGF0ZXN8ZW58MXx8fHwxNzk0NzUyOTQ3fDA&ixlib=rb-4.1.0',
        page: 'https://unsplash.com/photos/pink-and-white-flower-bud-beside-round-red-round-plate-YmEoHKxhOqg',
        photographer: 'Meghna R',
        photographerUrl: 'https://unsplash.com/@darkandflawed',
        downloadLocation:
          'https://api.unsplash.com/photos/YmEoHKxhOqg/download?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8MXx8dGVycmFjb3R0YSUyMGNlcmFtaWMlMjBwbGF0ZXN8ZW58MXx8fHwxNzk0NzUyOTQ3fDA',
      },
      {
        colour: 'Cream',
        url: 'https://images.unsplash.com/photo-1612293905838-667dea27cc79?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8Mnx8dGVycmFjb3R0YSUyMGNlcmFtaWMlMjBwbGF0ZXN8ZW58MXx8fHwxNzk0NzUyOTQ3fDA&ixlib=rb-4.1.0',
        page: 'https://unsplash.com/photos/yellow-apple-fruit-on-white-round-plate-Pu0sndkokuA',
        photographer: 'No Revisions',
        photographerUrl: 'https://unsplash.com/@norevisions',
        downloadLocation:
          'https://api.unsplash.com/photos/Pu0sndkokuA/download?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8Mnx8dGVycmFjb3R0YSUyMGNlcmFtaWMlMjBwbGF0ZXN8ZW58MXx8fHwxNzk0NzUyOTQ3fDA',
      },
    ],
  },
  {
    ref: 42,
    name: 'Accent Armchair',
    category: 'Furniture',
    description:
      'A Lagos-made accent armchair with a solid wood frame. Made to order in 3 weeks.',
    price: 380000,
    sizes: null,
    sizePrices: null,
    where: 'ikeja',
    photos: [
      {
        colour: 'Denim Blue',
        url: 'https://images.unsplash.com/photo-1506898667547-42e22a46e125?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8M3x8YWNjZW50JTIwYXJtY2hhaXJ8ZW58MXx8fHwxNzk0NzUyOTQ4fDA&ixlib=rb-4.1.0',
        page: 'https://unsplash.com/photos/person-taking-photo-of-grey-padded-chair-inside-room-ItMggD0EguY',
        photographer: 'Kari Shea',
        photographerUrl: 'https://unsplash.com/@karishea',
        downloadLocation:
          'https://api.unsplash.com/photos/ItMggD0EguY/download?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8M3x8YWNjZW50JTIwYXJtY2hhaXJ8ZW58MXx8fHwxNzk0NzUyOTQ4fDA',
      },
      {
        colour: 'Mustard',
        url: 'https://images.unsplash.com/photo-1616627547584-bf28cee262db?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8OHx8YWNjZW50JTIwYXJtY2hhaXJ8ZW58MXx8fHwxNzk0NzUyOTQ4fDA&ixlib=rb-4.1.0',
        page: 'https://unsplash.com/photos/person-in-black-pants-standing-beside-white-leather-armchair-P5tHZv-QTCA',
        photographer: 'Dylan Shoemaker',
        photographerUrl: 'https://unsplash.com/@dskpd0902',
        downloadLocation:
          'https://api.unsplash.com/photos/P5tHZv-QTCA/download?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8OHx8YWNjZW50JTIwYXJtY2hhaXJ8ZW58MXx8fHwxNzk0NzUyOTQ4fDA',
      },
      {
        colour: 'Forest',
        url: 'https://images.unsplash.com/photo-1579656592043-a20e25a4aa4b?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8Mnx8YWNjZW50JTIwYXJtY2hhaXJ8ZW58MXx8fHwxNzk0NzUyOTQ4fDA&ixlib=rb-4.1.0',
        page: 'https://unsplash.com/photos/white-throw-pillow-on-green-sofa-chair-8Rz_RIyp5FM',
        photographer: 'khloe arledge',
        photographerUrl: 'https://unsplash.com/@khloephoto',
        downloadLocation:
          'https://api.unsplash.com/photos/8Rz_RIyp5FM/download?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8Mnx8YWNjZW50JTIwYXJtY2hhaXJ8ZW58MXx8fHwxNzk0NzUyOTQ4fDA',
      },
    ],
  },
  {
    ref: 43,
    name: 'Iroko Lounge Chair',
    category: 'Furniture',
    description:
      'A low lounge chair in solid iroko with a woven seat. Made to order in our Lagos workshop, ready in about three weeks.',
    price: 290000,
    sizes: null,
    sizePrices: null,
    where: 'ikeja',
    photos: [
      {
        colour: 'Natural',
        url: 'https://images.unsplash.com/photo-1712926382189-dacbc6b89a01?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8M3x8bG91bmdlJTIwY2hhaXIlMjBsaXZpbmclMjByb29tfGVufDF8fHx8MTc5NDc3MTI5M3ww&ixlib=rb-4.1.0',
        page: 'https://unsplash.com/photos/a-chair-and-a-small-table-in-a-room-Y9iAaT2my2I',
        photographer: 'Clay Banks',
        photographerUrl: 'https://unsplash.com/@claybanks',
        downloadLocation:
          'https://api.unsplash.com/photos/Y9iAaT2my2I/download?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8M3x8bG91bmdlJTIwY2hhaXIlMjBsaXZpbmclMjByb29tfGVufDF8fHx8MTc5NDc3MTI5M3ww',
      },
    ],
  },
  {
    ref: 44,
    name: 'Wooden Coffee Table',
    category: 'Furniture',
    description:
      'A solid wood coffee table with a lower shelf. Made to order in 3 weeks.',
    price: 260000,
    sizes: null,
    sizePrices: null,
    where: 'ikeja',
    photos: [
      {
        colour: 'Natural',
        url: 'https://images.unsplash.com/photo-1777513538143-8525eb3943f6?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8NXx8d29vZGVuJTIwY29mZmVlJTIwdGFibGV8ZW58MXx8fHwxNzk0NzUyOTQ5fDA&ixlib=rb-4.1.0',
        page: 'https://unsplash.com/photos/a-rustic-wooden-coffee-table-with-books-and-vase-6OCmgz7n4fM',
        photographer: 'Suryakant Prajapati',
        photographerUrl: 'https://unsplash.com/@maxgraphic_01',
        downloadLocation:
          'https://api.unsplash.com/photos/6OCmgz7n4fM/download?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8NXx8d29vZGVuJTIwY29mZmVlJTIwdGFibGV8ZW58MXx8fHwxNzk0NzUyOTQ5fDA',
      },
    ],
  },
  {
    ref: 45,
    name: 'Round Side Table',
    category: 'Furniture',
    description: 'A round side table, just right beside the sofa.',
    price: 95000,
    sizes: null,
    sizePrices: null,
    where: 'ikeja',
    photos: [
      {
        colour: 'Olive',
        url: 'https://images.unsplash.com/photo-1759262151001-3f8841d02ce1?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8MXx8cm91bmQlMjBzaWRlJTIwdGFibGV8ZW58MXx8fHwxNzk0NzUyOTQ5fDA&ixlib=rb-4.1.0',
        page: 'https://unsplash.com/photos/a-cozy-armchair-next-to-a-small-side-table-wfGSxTZj1Bs',
        photographer: 'Caroline Badran',
        photographerUrl: 'https://unsplash.com/@___atmos',
        downloadLocation:
          'https://api.unsplash.com/photos/wfGSxTZj1Bs/download?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8MXx8cm91bmQlMjBzaWRlJTIwdGFibGV8ZW58MXx8fHwxNzk0NzUyOTQ5fDA',
      },
    ],
  },
  {
    ref: 46,
    name: 'Upholstered Ottoman',
    category: 'Furniture',
    description:
      'A round ottoman in soft leather: a footrest, an extra seat, or a coffee table with a tray on top. Made to order in Lagos.',
    price: 75000,
    sizes: null,
    sizePrices: null,
    where: 'ikeja',
    photos: [
      {
        colour: 'Terracotta',
        url: 'https://images.unsplash.com/photo-1764349109513-437ffb751893?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8NXx8b3R0b21hbiUyMHBvdWZ8ZW58MXx8fHwxNzk0NzcxMjk0fDA&ixlib=rb-4.1.0',
        page: 'https://unsplash.com/photos/brown-ottoman-and-small-side-table-against-orange-wall-Wh9YEd_gq38',
        photographer: 'Jason Leung',
        photographerUrl: 'https://unsplash.com/@ninjason',
        downloadLocation:
          'https://api.unsplash.com/photos/Wh9YEd_gq38/download?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8NXx8b3R0b21hbiUyMHBvdWZ8ZW58MXx8fHwxNzk0NzcxMjk0fDA',
      },
    ],
  },
  {
    ref: 47,
    name: 'Dining Chair, set of 2',
    category: 'Furniture',
    description:
      'Spindle-back dining chairs in solid hardwood, sold in pairs. Made to order in Lagos.',
    price: 240000,
    sizes: null,
    sizePrices: null,
    where: 'ikeja',
    photos: [
      {
        colour: 'Natural',
        url: 'https://images.unsplash.com/photo-1650476524564-f94dc9669067?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8Mnx8d29vZGVuJTIwZGluaW5nJTIwY2hhaXJ8ZW58MXx8fHwxNzk0NzcxMjk0fDA&ixlib=rb-4.1.0',
        page: 'https://unsplash.com/photos/a-wooden-chair-sitting-on-top-of-a-wooden-floor-RCWIK0fsETc',
        photographer: 'insung yoon',
        photographerUrl: 'https://unsplash.com/@insungpandora',
        downloadLocation:
          'https://api.unsplash.com/photos/RCWIK0fsETc/download?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8Mnx8d29vZGVuJTIwZGluaW5nJTIwY2hhaXJ8ZW58MXx8fHwxNzk0NzcxMjk0fDA',
      },
      {
        colour: 'Dark Walnut',
        url: 'https://images.unsplash.com/photo-1730373451883-45a448eb9bfc?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8NHx8d29vZGVuJTIwZGluaW5nJTIwY2hhaXJ8ZW58MXx8fHwxNzk0NzcxMjk0fDA&ixlib=rb-4.1.0',
        page: 'https://unsplash.com/photos/a-wooden-chair-sitting-on-top-of-a-hard-wood-floor-u2WU83PH6S4',
        photographer: 'Benoit Roy',
        photographerUrl: 'https://unsplash.com/@beroy',
        downloadLocation:
          'https://api.unsplash.com/photos/u2WU83PH6S4/download?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8NHx8d29vZGVuJTIwZGluaW5nJTIwY2hhaXJ8ZW58MXx8fHwxNzk0NzcxMjk0fDA',
      },
    ],
  },
  {
    ref: 48,
    name: 'Iroko Sideboard',
    category: 'Furniture',
    description:
      'A long, low sideboard in solid iroko with fluted doors. Made to order in Lagos, ready in about three weeks.',
    price: 650000,
    sizes: null,
    sizePrices: null,
    where: 'ikeja',
    photos: [
      {
        colour: 'Natural',
        url: 'https://images.unsplash.com/photo-1767963758785-b9def36c13e3?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8NXx8d29vZGVuJTIwc2lkZWJvYXJkfGVufDF8fHx8MTc5NDc3MTI5NHww&ixlib=rb-4.1.0',
        page: 'https://unsplash.com/photos/modern-wooden-sideboard-with-decorative-items-and-lamp-UrQeWGobTnI',
        photographer: 'Imani Bahati',
        photographerUrl: 'https://unsplash.com/@imani_bht',
        downloadLocation:
          'https://api.unsplash.com/photos/UrQeWGobTnI/download?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8NXx8d29vZGVuJTIwc2lkZWJvYXJkfGVufDF8fHx8MTc5NDc3MTI5NHww',
      },
      {
        colour: 'Dark Walnut',
        url: 'https://images.unsplash.com/photo-1713810958247-01dbd76b4a61?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8M3x8d29vZGVuJTIwc2lkZWJvYXJkfGVufDF8fHx8MTc5NDc3MTI5NHww&ixlib=rb-4.1.0',
        page: 'https://unsplash.com/photos/a-wooden-cabinet-sitting-in-a-room-next-to-a-window-R2t6RHjCYFM',
        photographer: 'Jason Leung',
        photographerUrl: 'https://unsplash.com/@ninjason',
        downloadLocation:
          'https://api.unsplash.com/photos/R2t6RHjCYFM/download?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8M3x8d29vZGVuJTIwc2lkZWJvYXJkfGVufDF8fHx8MTc5NDc3MTI5NHww',
      },
    ],
  },
  {
    ref: 49,
    name: 'Woven Bench',
    category: 'Furniture',
    description:
      'A hardwood bench with a hand-woven cane seat and a loose cushion, for the hallway or the foot of the bed.',
    price: 140000,
    sizes: null,
    sizePrices: null,
    where: 'ikeja',
    photos: [
      {
        colour: 'Natural',
        url: 'https://images.unsplash.com/photo-1655149555319-54dcacd6fc52?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8Nnx8cmF0dGFuJTIwYmVuY2h8ZW58MXx8fHwxNzk0NzcxNDgwfDA&ixlib=rb-4.1.0',
        page: 'https://unsplash.com/photos/a-bed-and-chair-in-a-room-yBKOTddy-5M',
        photographer: 'Rosemary Media',
        photographerUrl: 'https://unsplash.com/@rosemarymedia',
        downloadLocation:
          'https://api.unsplash.com/photos/yBKOTddy-5M/download?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8Nnx8cmF0dGFuJTIwYmVuY2h8ZW58MXx8fHwxNzk0NzcxNDgwfDA',
      },
    ],
  },
  {
    ref: 50,
    name: 'Eau de Parfum No. 1, Lagos Rain',
    category: 'Fragrance',
    description:
      'Petrichor, green mango and vetiver: the first storm after a hot Lagos afternoon. Our first scent.',
    price: 55000,
    sizes: ['30 ml', '50 ml', '100 ml'],
    sizePrices: {
      '30 ml': 38000,
      '50 ml': 55000,
      '100 ml': 85000,
    },
    where: 'both',
    photos: [
      {
        colour: 'Clear',
        url: 'https://images.unsplash.com/photo-1594125311687-3b1b3eafa9f4?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8M3x8cGVyZnVtZSUyMG9pbCUyMGJvdHRsZXxlbnwxfHx8fDE3OTQ3NzEyOTZ8MA&ixlib=rb-4.1.0',
        page: 'https://unsplash.com/photos/clear-glass-bottle-on-white-table-iDDGJt3veps',
        photographer: 'Fulvio Ciccolo',
        photographerUrl: 'https://unsplash.com/@scentspiracy',
        downloadLocation:
          'https://api.unsplash.com/photos/iDDGJt3veps/download?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8M3x8cGVyZnVtZSUyMG9pbCUyMGJvdHRsZXxlbnwxfHx8fDE3OTQ3NzEyOTZ8MA',
      },
    ],
  },
  {
    ref: 51,
    name: 'Eau de Parfum No. 2, Oud & Amber',
    category: 'Fragrance',
    description:
      'Oud, amber and a little smoke, warm and slow to fade. For evenings and owambe nights.',
    price: 60000,
    sizes: ['30 ml', '50 ml', '100 ml'],
    sizePrices: {
      '30 ml': 42000,
      '50 ml': 60000,
      '100 ml': 95000,
    },
    where: 'both',
    photos: [
      {
        colour: 'Amber',
        url: 'https://images.unsplash.com/photo-1638295916768-459f6cf440bc?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8MXx8YW1iZXIlMjBwZXJmdW1lJTIwYm90dGxlfGVufDF8fHx8MTc5NDc3MTI5Nnww&ixlib=rb-4.1.0',
        page: 'https://unsplash.com/photos/a-bottle-of-perfume-sitting-on-top-of-a-table-vf6DtLlwjTk',
        photographer: 'Akhilesh Sharma',
        photographerUrl: 'https://unsplash.com/@fotonium',
        downloadLocation:
          'https://api.unsplash.com/photos/vf6DtLlwjTk/download?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8MXx8YW1iZXIlMjBwZXJmdW1lJTIwYm90dGxlfGVufDF8fHx8MTc5NDc3MTI5Nnww',
      },
    ],
  },
  {
    ref: 52,
    name: 'Oud Attar Oil, 12 ml',
    category: 'Fragrance',
    description:
      'Pure oud attar in a cut-glass bottle. No alcohol: a drop on the wrist lasts all day.',
    price: 28000,
    sizes: null,
    sizePrices: null,
    where: 'both',
    photos: [
      {
        colour: 'Gold',
        url: 'https://images.unsplash.com/photo-1654524438549-10892fe4aec4?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8MXx8cGVyZnVtZSUyMHNhbXBsZSUyMHZpYWxzfGVufDF8fHx8MTc5NDc3MTI5N3ww&ixlib=rb-4.1.0',
        page: 'https://unsplash.com/photos/two-bottles-of-perfume-sitting-on-top-of-a-white-box-V5JWHHJ5d-I',
        photographer: 'Marek Mucha',
        photographerUrl: 'https://unsplash.com/@marcc',
        downloadLocation:
          'https://api.unsplash.com/photos/V5JWHHJ5d-I/download?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8MXx8cGVyZnVtZSUyMHNhbXBsZSUyMHZpYWxzfGVufDF8fHx8MTc5NDc3MTI5N3ww',
      },
    ],
  },
  {
    ref: 53,
    name: 'Body Mist',
    category: 'Fragrance',
    description:
      'A light lemongrass and citrus mist for skin and hair. Spray, cool down, go again.',
    price: 14000,
    sizes: null,
    sizePrices: null,
    where: 'both',
    photos: [
      {
        colour: 'Citrus',
        url: 'https://images.unsplash.com/photo-1663271450249-8af0b26e5348?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8NHx8bWlzdCUyMHNwcmF5JTIwYm90dGxlfGVufDF8fHx8MTc5NDc3MTQ4MXww&ixlib=rb-4.1.0',
        page: 'https://unsplash.com/photos/a-bottle-of-water-and-lemons-NXC5BSNFugQ',
        photographer: 'Sarah Rose Duke',
        photographerUrl: 'https://unsplash.com/@sarahdukee',
        downloadLocation:
          'https://api.unsplash.com/photos/NXC5BSNFugQ/download?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8NHx8bWlzdCUyMHNwcmF5JTIwYm90dGxlfGVufDF8fHx8MTc5NDc3MTQ4MXww',
      },
    ],
  },
  {
    ref: 54,
    name: 'Discovery Set',
    category: 'Fragrance',
    description:
      '2 ml each of No. 1, No. 2 and the oud attar, to find yours before the full bottle.',
    price: 18000,
    sizes: null,
    sizePrices: null,
    where: 'both',
    photos: [
      {
        colour: 'Mixed',
        url: 'https://images.unsplash.com/photo-1622952826417-6212791163ab?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8N3x8cGVyZnVtZSUyMHNhbXBsZSUyMHZpYWxzfGVufDF8fHx8MTc5NDc3MTI5N3ww&ixlib=rb-4.1.0',
        page: 'https://unsplash.com/photos/three-glass-bottles-on-white-table-XAlAxdYh7Wg',
        photographer: 'Kier in Sight Archives',
        photographerUrl: 'https://unsplash.com/@kierinsightarchives',
        downloadLocation:
          'https://api.unsplash.com/photos/XAlAxdYh7Wg/download?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8N3x8cGVyZnVtZSUyMHNhbXBsZSUyMHZpYWxzfGVufDF8fHx8MTc5NDc3MTI5N3ww',
      },
    ],
  },
  {
    ref: 55,
    name: 'Scented Candle',
    category: 'Fragrance',
    description:
      'Oud & Amber in an amber glass jar, hand-poured in Lagos. About 45 hours of slow, even burn.',
    price: 15000,
    sizes: null,
    sizePrices: null,
    where: 'both',
    photos: [
      {
        colour: 'Amber',
        url: 'https://images.unsplash.com/photo-1714228499605-367154d9bdb2?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8NXx8c2NlbnRlZCUyMGNhbmRsZSUyMGphcnxlbnwxfHx8fDE3OTQ3NzEyOTd8MA&ixlib=rb-4.1.0',
        page: 'https://unsplash.com/photos/a-lit-candle-sitting-on-top-of-a-table-CUoyo6Pz0pU',
        photographer: 'Natali Martynova',
        photographerUrl: 'https://unsplash.com/@natamarty',
        downloadLocation:
          'https://api.unsplash.com/photos/CUoyo6Pz0pU/download?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8NXx8c2NlbnRlZCUyMGNhbmRsZSUyMGphcnxlbnwxfHx8fDE3OTQ3NzEyOTd8MA',
      },
    ],
  },
  {
    ref: 56,
    name: 'Reed Diffuser',
    category: 'Fragrance',
    description:
      'Oud & Amber for the room, on natural reeds. Turn them once a week; it lasts about three months.',
    price: 18000,
    sizes: null,
    sizePrices: null,
    where: 'both',
    photos: [
      {
        colour: 'Amber',
        url: 'https://images.unsplash.com/photo-1750433101188-8284e112d250?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8Mnx8cmVlZCUyMGRpZmZ1c2VyfGVufDF8fHx8MTc5NDc3MTI5N3ww&ixlib=rb-4.1.0',
        page: 'https://unsplash.com/photos/a-reed-diffuser-sits-on-a-wooden-plate-8bZN2Rd0uME',
        photographer: 'Chamfjord.',
        photographerUrl: 'https://unsplash.com/@chamfjord',
        downloadLocation:
          'https://api.unsplash.com/photos/8bZN2Rd0uME/download?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8Mnx8cmVlZCUyMGRpZmZ1c2VyfGVufDF8fHx8MTc5NDc3MTI5N3ww',
      },
    ],
  },
  {
    ref: 57,
    name: 'Raw Shea Butter, 250 g',
    category: 'Beauty',
    description:
      "Unrefined shea butter from women's cooperatives in the north, for skin, hair and everything in between.",
    price: 6500,
    sizes: null,
    sizePrices: null,
    where: 'both',
    photos: [
      {
        colour: 'Natural',
        url: 'https://images.unsplash.com/photo-1702650730093-43cfa3237228?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8M3x8c2hlYSUyMGJ1dHRlcnxlbnwxfHx8fDE3OTQ3NzEyOTh8MA&ixlib=rb-4.1.0',
        page: 'https://unsplash.com/photos/a-bowl-of-food-that-is-on-a-table-dmusxNBR2hk',
        photographer: 'Alex Bayev',
        photographerUrl: 'https://unsplash.com/@alexbayev',
        downloadLocation:
          'https://api.unsplash.com/photos/dmusxNBR2hk/download?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8M3x8c2hlYSUyMGJ1dHRlcnxlbnwxfHx8fDE3OTQ3NzEyOTh8MA',
      },
    ],
  },
  {
    ref: 58,
    name: 'African Black Soap, 200 g',
    category: 'Beauty',
    description:
      'Ọṣẹ dúdú made the old way, with plantain-skin ash, palm kernel oil and shea. Gentle enough for the face.',
    price: 4500,
    sizes: null,
    sizePrices: null,
    where: 'both',
    photos: [
      {
        colour: 'Black',
        url: 'https://images.unsplash.com/photo-1612800083994-d568da6256ba?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8Mnx8Y2hhcmNvYWwlMjBzb2FwJTIwYmFyfGVufDF8fHx8MTc5NDc3MTUyN3ww&ixlib=rb-4.1.0',
        page: 'https://unsplash.com/photos/white-and-black-chocolate-bar-7oJwvrTnNYo',
        photographer: 'Sincerely Media',
        photographerUrl: 'https://unsplash.com/@sincerelymedia',
        downloadLocation:
          'https://api.unsplash.com/photos/7oJwvrTnNYo/download?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8Mnx8Y2hhcmNvYWwlMjBzb2FwJTIwYmFyfGVufDF8fHx8MTc5NDc3MTUyN3ww',
      },
    ],
  },
  {
    ref: 59,
    name: 'Baobab Body Oil, 100 ml',
    category: 'Beauty',
    description:
      'Cold-pressed baobab oil that sinks in fast and leaves skin soft, not shiny.',
    price: 9000,
    sizes: null,
    sizePrices: null,
    where: 'both',
    photos: [
      {
        colour: 'Gold',
        url: 'https://images.unsplash.com/photo-1722933375700-e297a7996265?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8MXx8Ym9keSUyMG9pbCUyMGJvdHRsZXxlbnwxfHx8fDE3OTQ3NzEyOTh8MA&ixlib=rb-4.1.0',
        page: 'https://unsplash.com/photos/a-bottle-of-oil-sitting-on-top-of-a-table-S90LSxOB1HA',
        photographer: 'Naas Nahas (DStudio)',
        photographerUrl: 'https://unsplash.com/@naasnahas',
        downloadLocation:
          'https://api.unsplash.com/photos/S90LSxOB1HA/download?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8MXx8Ym9keSUyMG9pbCUyMGJvdHRsZXxlbnwxfHx8fDE3OTQ3NzEyOTh8MA',
      },
    ],
  },
];

/** Photos for bundles, which the seed makes in addBundles. */
export const DEMO_BUNDLE_PHOTOS: Record<string, DemoPhoto> = {
  'Shea & Soap Gift Box': {
    colour: 'Natural',
    url: 'https://images.unsplash.com/photo-1764764138818-0b22ab4d4023?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8Mnx8a3JhZnQlMjBnaWZ0JTIwYm94fGVufDF8fHx8MTc5NDc3MTU5Nnww&ixlib=rb-4.1.0',
    page: 'https://unsplash.com/photos/gift-box-wrapped-with-twine-and-festive-greenery-l6A1CggyaS4',
    photographer: 'Raymond Petrik',
    photographerUrl: 'https://unsplash.com/@raymondpetrik',
    downloadLocation:
      'https://api.unsplash.com/photos/l6A1CggyaS4/download?ixid=M3wxMTM0NzAzfDB8MXxzZWFyY2h8Mnx8a3JhZnQlMjBnaWZ0JTIwYm94fGVufDF8fHx8MTc5NDc3MTU5Nnww',
  },
};
