import { BarcodeService } from '../services/barcode.service';

type Row = { id: string; barcode: string | null; sku: string | null };

/** A query chain that ends in `rows`, whatever is called on the way. */
const chain = (
  rows: () => unknown[],
  onSet?: (v: { barcode?: string }) => void,
) => {
  const q: Record<string, unknown> = {};
  for (const step of ['from', 'leftJoin', 'where', 'orderBy', 'returning'])
    q[step] = () => q;
  q.set = (v: { barcode?: string }) => {
    onSet?.(v);
    return q;
  };
  q.execute = () => Promise.resolve(rows());
  return q;
};

const row = (id: string, barcode: string | null) => ({
  id,
  barcode,
  sku: `01A0D8-PETROL-BLUE-${id}`,
  title: 'Petrol Blue',
  regularPrice: '75000.00',
  currency: 'NGN',
  productName: `Throw ${id}`,
});

/** Runs a labels PDF over `rows`, and returns its HTML and what was saved. */
async function print(rows: Row[], taken: string[] = []) {
  const saved: string[] = [];
  const selects = [
    () => rows,
    () => taken.map((barcode) => ({ barcode, sku: null })),
  ];
  const db = {
    select: () => chain(selects.shift() ?? (() => [])),
    update: () => {
      let barcode: string | undefined;
      return chain(
        () => [{ barcode }],
        (v) => {
          barcode = v.barcode;
          saved.push(v.barcode!);
        },
      );
    },
  };
  const upload = jest.fn().mockResolvedValue({ url: 'https://cdn.test/x.pdf' });
  const service = new BarcodeService(
    db as never,
    { uploadPublicObject: upload } as never,
    { bumpCompanyVersion: jest.fn() } as never,
  );
  const htmlToPdf = jest
    .spyOn(
      service as unknown as { htmlToPdf: () => Promise<Buffer> },
      'htmlToPdf',
    )
    .mockResolvedValue(Buffer.from('pdf'));

  await service.generateLabelsPdf(
    'company',
    rows.map((r) => r.id),
    'code128',
    'thermal_40x30',
  );
  const html = (htmlToPdf.mock.calls[0] as unknown as [string])[0];
  return { html, saved, uploads: upload.mock.calls.length };
}

describe('barcode labels', () => {
  it('draws every barcode in the label, with no picture to download', async () => {
    const { html, uploads } = await print([
      row('a', '48201937'),
      row('b', '59313048'),
    ]);

    expect(html).not.toContain('<img');
    expect(html.match(/<svg /g)).toHaveLength(2);
    expect(uploads).toBe(1); // the PDF
  });

  it('prints an 8-digit code with bars 3 printer dots wide', async () => {
    const { html } = await print([row('a', '48201937')]);

    // 79 bars and gaps of 0.375mm.
    expect(html).toContain('width:29.625mm');
  });

  it('keeps a barcode that is there, and saves a new number for one that is not', async () => {
    const { html, saved } = await print([
      row('a', '5012345678900'),
      row('b', null),
      row('c', ' '),
    ]);

    expect(html).toContain('5012345678900');
    expect(saved).toHaveLength(2);
    expect(new Set(saved).size).toBe(2);
    for (const code of saved) {
      expect(code).toMatch(/^[1-9]\d{7}$/);
      expect(html).toContain(code);
    }
  });
});
