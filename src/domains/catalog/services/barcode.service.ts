import { Injectable, Inject, NotFoundException } from '@nestjs/common';
import { randomInt } from 'node:crypto';
import { and, asc, eq, isNotNull, isNull, ne, or, sql } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import {
  inventoryItems,
  productVariants,
  products,
} from 'src/infrastructure/drizzle/schema';
import { AwsService } from 'src/infrastructure/aws/aws.service';
import { CacheService } from 'src/infrastructure/cache/cache.service';
import * as bwipjs from 'bwip-js';
import { inArray } from 'drizzle-orm';
import {
  BarcodeFormat,
  GenerateBarcodeResult,
  BarcodeLabelData,
  LabelSheetLayout,
} from '../input/barcode.type';

const LABEL_BAR_HEIGHT_MM = 11;

@Injectable()
export class BarcodeService {
  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly aws: AwsService,
    private readonly cache: CacheService,
  ) {}

  // ─────────────────────────────────────────────────────────────
  // 1. Barcode values
  //    A variant's own barcode, else a new short number
  // ─────────────────────────────────────────────────────────────

  // Usage signal for the admin nav's progressive disclosure — "has this
  // merchant ever generated a barcode" (i.e. any variant with a barcode
  // value set), not a full listing, just a cheap count.
  async countGenerated(companyId: string): Promise<number> {
    const [{ count }] = await this.db
      .select({ count: sql<number>`count(*)` })
      .from(productVariants)
      .where(
        and(
          eq(productVariants.companyId, companyId),
          isNotNull(productVariants.barcode),
        ),
      );

    return Number(count ?? 0);
  }

  /**
   * `count` new barcodes no variant of this company uses, as a barcode or
   * as a SKU (a scan matches either). Eight digits: SKUs are too long to
   * print on a 40mm label with bars wide enough to scan. Never starting
   * with 0, which some scanners and spreadsheets drop.
   */
  private async unusedBarcodes(
    companyId: string,
    count: number,
  ): Promise<string[]> {
    const codes = new Set<string>();

    while (codes.size < count) {
      const batch = new Set<string>();
      while (codes.size + batch.size < count) {
        const code = String(randomInt(10_000_000, 100_000_000));
        if (!codes.has(code)) batch.add(code);
      }

      const tried = [...batch];
      const taken = await this.db
        .select({ barcode: productVariants.barcode, sku: productVariants.sku })
        .from(productVariants)
        .where(
          and(
            eq(productVariants.companyId, companyId),
            or(
              inArray(productVariants.barcode, tried),
              inArray(productVariants.sku, tried),
            ),
          ),
        )
        .execute();
      const used = new Set(taken.flatMap((t) => [t.barcode, t.sku]));

      for (const code of tried) if (!used.has(code)) codes.add(code);
    }

    return [...codes];
  }

  /**
   * Each variant's barcode, by variant id. One that has a barcode keeps
   * it, whether we made it or the merchant typed a supplier's; the rest
   * get a new one, saved before it can be printed.
   */
  private async ensureBarcodes(
    companyId: string,
    variants: { id: string; barcode: string | null }[],
  ): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    const missing: string[] = [];
    for (const v of variants) {
      const existing = v.barcode?.trim();
      if (existing) out.set(v.id, existing);
      else missing.push(v.id);
    }
    if (!missing.length) return out;

    const codes = await this.unusedBarcodes(companyId, missing.length);

    for (const [i, id] of missing.entries()) {
      const thisVariant = and(
        eq(productVariants.companyId, companyId),
        eq(productVariants.id, id),
      );
      const [saved] = await this.db
        .update(productVariants)
        .set({ barcode: codes[i], updatedAt: new Date() })
        .where(
          and(
            thisVariant,
            sql`NULLIF(TRIM(${productVariants.barcode}), '') IS NULL`,
          ),
        )
        .returning({ barcode: productVariants.barcode })
        .execute();
      if (saved?.barcode) {
        out.set(id, saved.barcode);
        continue;
      }

      // Another request gave it one in the meantime: that one stands.
      const [current] = await this.db
        .select({ barcode: productVariants.barcode })
        .from(productVariants)
        .where(thisVariant)
        .execute();
      const barcode = current?.barcode?.trim();
      if (!barcode) throw new NotFoundException('Variant not found');
      out.set(id, barcode);
    }

    await this.cache.bumpCompanyVersion(companyId);
    return out;
  }

  // ─────────────────────────────────────────────────────────────
  // 2. Render a barcode via bwip-js: a PNG for the admin's product
  //    page, an SVG for printed labels
  // ─────────────────────────────────────────────────────────────

  private async renderBarcodePng(
    value: string,
    format: BarcodeFormat = 'code128',
  ): Promise<Buffer> {
    return bwipjs.toBuffer({
      bcid: format,
      text: value,
      // Rendered well above the size it's shown at, so it's always
      // scaled down (crisp) and never up (blurry).
      scale: 8,
      height: 12,
      includetext: true,
      textxalign: 'center',
      textsize: 10,
      backgroundcolor: 'ffffff',
    });
  }

  /**
   * The barcode drawn into the label itself. Labels used to point at an
   * uploaded picture each, and a sheet of 1,033 came out with 152 blank
   * because those downloads failed (2026-12-31).
   *
   * The narrowest bar is 3 dots of a 203dpi label printer (0.375mm) where
   * that fits, else 2. A code too long for either is squeezed into the
   * width there is, and may not scan.
   */
  private renderLabelBarcode(
    value: string,
    format: BarcodeFormat,
    maxWidthMm: number,
  ): string {
    const square = format === 'qrcode';
    const svg = bwipjs.toSVG({
      bcid: format,
      text: value,
      scale: 1,
      ...(square ? {} : { height: 10 }),
    });
    const modules = Number(/viewBox="0 0 ([\d.]+)/.exec(svg)?.[1]);

    const widthMm = square
      ? LABEL_BAR_HEIGHT_MM
      : ([0.375, 0.25]
          .map((bar) => bar * modules)
          .find((width) => width <= maxWidthMm) ?? maxWidthMm);

    return svg.replace(
      '<svg ',
      `<svg class="barcode" preserveAspectRatio="none" style="width:${widthMm.toFixed(3)}mm;height:${LABEL_BAR_HEIGHT_MM}mm" `,
    );
  }

  // ─────────────────────────────────────────────────────────────
  // 3. Generate + upload barcode for a single variant
  // ─────────────────────────────────────────────────────────────

  async generateForVariant(
    companyId: string,
    variantId: string,
    format: BarcodeFormat = 'code128',
  ): Promise<GenerateBarcodeResult> {
    const variant = await this.db.query.productVariants.findFirst({
      where: and(
        eq(productVariants.companyId, companyId),
        eq(productVariants.id, variantId),
      ),
    });

    if (!variant) throw new NotFoundException('Variant not found');

    const barcodes = await this.ensureBarcodes(companyId, [
      { id: variantId, barcode: variant.barcode },
    ]);
    const barcodeValue = barcodes.get(variantId)!;
    const png = await this.renderBarcodePng(barcodeValue, format);

    const key = `companies/${companyId}/barcodes/variants/${variantId}/${format}-${barcodeValue}.png`;

    const { url } = await this.aws.uploadPublicObject({
      key,
      body: png,
      contentType: 'image/png',
    });

    if (variant.barcodeImageUrl !== url) {
      await this.db
        .update(productVariants)
        .set({
          barcodeImageUrl: url,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(productVariants.companyId, companyId),
            eq(productVariants.id, variantId),
          ),
        )
        .execute();

      await this.cache.bumpCompanyVersion(companyId);
    }

    return {
      variantId,
      barcode: barcodeValue,
      barcodeImageUrl: url,
      storageKey: key,
    };
  }

  // ─────────────────────────────────────────────────────────────
  // 4. Lookup variant by barcode or SKU (for mobile scanning)
  // ─────────────────────────────────────────────────────────────

  async lookupByBarcode(companyId: string, storeId: string, value: string) {
    const trimmed = value.trim();

    const variant = await this.db.query.productVariants.findFirst({
      where: and(
        eq(productVariants.companyId, companyId),
        eq(productVariants.storeId, storeId),
        or(
          eq(productVariants.barcode, trimmed),
          eq(productVariants.sku, trimmed),
        ),
      ),
    });

    if (!variant)
      throw new NotFoundException(`No variant found for barcode: ${trimmed}`);

    const product = await this.db.query.products.findFirst({
      where: and(
        eq(products.companyId, companyId),
        eq(products.id, variant.productId),
      ),
      columns: { name: true },
    });

    return {
      id: variant.id,
      productId: variant.productId,
      title: variant.title,
      sku: variant.sku ?? null,
      barcode: variant.barcode ?? null,
      productName: product?.name ?? null,
      regularPrice: variant.regularPrice ?? null,
      salePrice: variant.salePrice ?? null,
      currency: variant.currency ?? null,
      isActive: variant.isActive,
    };
  }

  async lookupByBarcodeForPOS(
    companyId: string,
    storeId: string,
    locationId: string,
    value: string,
  ) {
    const trimmed = value.trim();

    const variant = await this.db.query.productVariants.findFirst({
      where: and(
        eq(productVariants.companyId, companyId),
        eq(productVariants.storeId, storeId),
        or(
          eq(productVariants.barcode, trimmed),
          eq(productVariants.sku, trimmed),
        ),
      ),
    });

    if (!variant)
      throw new NotFoundException(`No variant found for barcode: ${trimmed}`);

    const product = await this.db.query.products.findFirst({
      where: and(
        eq(products.companyId, companyId),
        eq(products.id, variant.productId),
      ),
      columns: { name: true },
    });

    // ← stock at this specific location only
    const [inventoryRow] = await this.db
      .select({
        available: inventoryItems.available,
      })
      .from(inventoryItems)
      .where(
        and(
          eq(inventoryItems.companyId, companyId),
          eq(inventoryItems.productVariantId, variant.id),
          eq(inventoryItems.locationId, locationId),
        ),
      )
      .limit(1)
      .execute();

    const suggestedUnitPrice = (() => {
      const sale = Number(variant.salePrice ?? 0);
      const regular = Number(variant.regularPrice ?? 0);
      if (sale > 0) return sale;
      if (regular > 0) return regular;
      return 0;
    })();

    return {
      id: variant.id,
      title: variant.title,
      sku: variant.sku ?? null,
      barcode: variant.barcode ?? null,
      productName: product?.name ?? null,
      regularPrice: variant.regularPrice ?? null,
      salePrice: variant.salePrice ?? null,
      suggestedUnitPrice,
      currency: variant.currency ?? null,
      isActive: variant.isActive,
      available: Number(inventoryRow?.available ?? 0), // ← location stock
    };
  }

  // ─────────────────────────────────────────────────────────────
  // 5. Generate PDF label sheet for multiple variants
  //    Returns S3 URL of the PDF
  // ─────────────────────────────────────────────────────────────

  async generateLabelsPdf(
    companyId: string,
    variantIds: string[],
    format: BarcodeFormat = 'code128',
    layout: LabelSheetLayout = 'a4_sheet',
  ) {
    if (!variantIds.length) throw new NotFoundException('No variants provided');

    const rows = await this.db
      .select({
        id: productVariants.id,
        title: productVariants.title,
        sku: productVariants.sku,
        barcode: productVariants.barcode,
        regularPrice: productVariants.regularPrice,
        currency: productVariants.currency,
        productName: products.name,
      })
      .from(productVariants)
      .leftJoin(
        products,
        and(
          eq(products.companyId, productVariants.companyId),
          eq(products.id, productVariants.productId),
        ),
      )
      .where(
        and(
          eq(productVariants.companyId, companyId),
          inArray(productVariants.id, variantIds),
        ),
      )
      // By name, so a shop can find a product's labels in a long print.
      .orderBy(
        asc(products.name),
        asc(productVariants.title),
        asc(productVariants.id),
      )
      .execute();

    if (!rows.length) throw new NotFoundException('No variants found');

    const barcodes = await this.ensureBarcodes(companyId, rows);

    // The bars plus the blank margin a scanner needs either side of them,
    // inside a 40mm thermal label or a third of an A4 page.
    const maxWidthMm = layout === 'thermal_40x30' ? 34 : 50;

    const labels: BarcodeLabelData[] = rows.map((v) => {
      const barcode = barcodes.get(v.id)!;
      return {
        variantId: v.id,
        productName: v.productName ?? 'Product',
        variantTitle: v.title ?? null,
        sku: v.sku ?? null,
        barcode,
        barcodeSvg: this.renderLabelBarcode(barcode, format, maxWidthMm),
        regularPrice: v.regularPrice ?? null,
        currency: v.currency ?? null,
      };
    });

    const html =
      layout === 'thermal_40x30'
        ? this.buildThermalLabelHtml(labels)
        : this.buildLabelSheetHtml(labels);
    const pdfBuffer = await this.htmlToPdf(html, layout);

    const stamp = Date.now();
    const key = `companies/${companyId}/barcodes/label-sheets/labels-${stamp}.pdf`;

    const { url } = await this.aws.uploadPublicObject({
      key,
      body: pdfBuffer,
      contentType: 'application/pdf',
    });

    return { pdfUrl: url, storageKey: key, count: labels.length };
  }

  // ─────────────────────────────────────────────────────────────
  // 6. HTML label sheet template
  //    3-column grid, each label: barcode image + name + SKU + price
  // ─────────────────────────────────────────────────────────────

  private buildLabelSheetHtml(labels: BarcodeLabelData[]): string {
    const labelCards = labels
      .map(
        (l) => `
        <div class="label">
          <div class="product-name">${this.escape(l.productName)}</div>
          ${l.variantTitle ? `<div class="variant-title">${this.escape(l.variantTitle)}</div>` : ''}
          ${l.barcodeSvg}
          <div class="barcode-value">${this.escape(l.barcode)}</div>
          ${l.sku ? `<div class="sku">SKU: ${this.escape(l.sku)}</div>` : ''}
          ${l.regularPrice ? `<div class="price">${l.currency ?? ''} ${Number(l.regularPrice).toLocaleString('en-NG', { minimumFractionDigits: 2 })}</div>` : ''}
        </div>
      `,
      )
      .join('');

    return `
      <!DOCTYPE html>
      <html>
      <head>
        <meta charset="UTF-8" />
        <style>
          * { box-sizing: border-box; margin: 0; padding: 0; }

          body {
            font-family: -apple-system, Arial, sans-serif;
            background: #fff;
            padding: 10mm;
          }

          .grid {
            display: grid;
            grid-template-columns: repeat(3, minmax(0, 1fr));
            gap: 6mm;
          }

          .label {
            border: 1px solid #ccc;
            border-radius: 4px;
            padding: 6px 8px;
            text-align: center;
            page-break-inside: avoid;
            background: #fff;
          }

          .product-name {
            font-size: 11px;
            font-weight: 700;
            color: #1a1a2e;
            margin-bottom: 2px;
            white-space: nowrap;
            overflow: hidden;
            text-overflow: ellipsis;
          }

          .variant-title {
            font-size: 9px;
            color: #555;
            margin-bottom: 4px;
          }

          .barcode {
            display: block;
            margin: 4px auto;
          }

          .barcode-value {
            font-size: 8px;
            color: #333;
            letter-spacing: 1px;
            margin-top: 2px;
          }

          .sku {
            font-size: 8px;
            color: #888;
            margin-top: 2px;
          }

          .price {
            font-size: 11px;
            font-weight: 700;
            color: #00626F;
            margin-top: 4px;
          }

          @media print {
            body { padding: 0; }
          }
        </style>
      </head>
      <body>
        <div class="grid">
          ${labelCards}
        </div>
      </body>
      </html>
    `;
  }

  // ─────────────────────────────────────────────────────────────
  // 6b. Thermal roll template — one label per page, sized to a
  //     40x30mm direct-thermal roll (Zebra/TSC/Xprinter — the common
  //     small-retail size). No grid, no page margin: the printer's
  //     own feed handles spacing between labels, and each "page" in
  //     the PDF is exactly one physical label.
  // ─────────────────────────────────────────────────────────────

  private buildThermalLabelHtml(labels: BarcodeLabelData[]): string {
    const labelPages = labels
      .map(
        (l) => `
        <div class="label">
          <div class="product-name">${this.escape(l.productName)}</div>
          ${l.variantTitle ? `<div class="variant-title">${this.escape(l.variantTitle)}</div>` : ''}
          ${l.barcodeSvg}
          <div class="barcode-value">${this.escape(l.barcode)}</div>
          ${l.regularPrice ? `<div class="price">${l.currency ?? ''} ${Number(l.regularPrice).toLocaleString('en-NG', { minimumFractionDigits: 2 })}</div>` : ''}
        </div>
      `,
      )
      .join('');

    return `
      <!DOCTYPE html>
      <html>
      <head>
        <meta charset="UTF-8" />
        <style>
          * { box-sizing: border-box; margin: 0; padding: 0; }

          @page {
            size: 40mm 30mm;
            margin: 0;
          }

          body {
            font-family: -apple-system, Arial, sans-serif;
            background: #fff;
          }

          .label {
            width: 40mm;
            height: 30mm;
            padding: 1.5mm 2mm;
            display: flex;
            flex-direction: column;
            align-items: center;
            justify-content: center;
            text-align: center;
            page-break-after: always;
            overflow: hidden;
          }

          .label:last-child { page-break-after: auto; }

          .product-name {
            font-size: 7px;
            font-weight: 700;
            color: #1a1a2e;
            line-height: 1.1;
            max-height: 16px;
            overflow: hidden;
            white-space: nowrap;
            text-overflow: ellipsis;
            width: 100%;
          }

          .variant-title {
            font-size: 6px;
            color: #555;
          }

          .barcode {
            display: block;
            flex-shrink: 0;
            margin: 0.5mm 0;
          }

          .barcode-value {
            font-size: 6.5px;
            color: #333;
            letter-spacing: 0.5px;
          }

          .price {
            font-size: 8px;
            font-weight: 700;
            color: #00626F;
            margin-top: 0.5mm;
          }
        </style>
      </head>
      <body>
        ${labelPages}
      </body>
      </html>
    `;
  }

  private escape(str: string): string {
    return str
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  // ─────────────────────────────────────────────────────────────
  // 7. Playwright PDF renderer — same pattern as InvoicePdfService
  // ─────────────────────────────────────────────────────────────

  private async htmlToPdf(
    html: string,
    layout: LabelSheetLayout = 'a4_sheet',
  ): Promise<Buffer> {
    const { chromium } = await import('playwright-chromium');

    const browser = await chromium.launch({
      headless: true,
      args: ['--no-sandbox', '--disable-setuid-sandbox'],
    });

    // Closed even when the PDF fails: a browser left open holds its memory
    // until the server restarts.
    try {
      const context = await browser.newContext();
      const page = await context.newPage();

      // Nothing to download: the barcodes are drawn in the HTML.
      await page.setContent(html, { waitUntil: 'load' });

      // The thermal layout sets its own @page size (40x30mm, one label per
      // page) in the HTML itself — passing a `format`/`width`/`height` here
      // too would conflict with it, so only the A4 sheet gets explicit
      // dimensions from Playwright.
      const pdfBuffer = await page.pdf(
        layout === 'thermal_40x30'
          ? { printBackground: true, preferCSSPageSize: true }
          : {
              format: 'A4',
              margin: {
                top: '10mm',
                bottom: '10mm',
                left: '10mm',
                right: '10mm',
              },
              printBackground: true,
            },
      );

      return pdfBuffer;
    } finally {
      await browser.close();
    }
  }

  // ─────────────────────────────────────────────────────────────
  // 8. Bulk generate barcodes for all variants of a product
  // ─────────────────────────────────────────────────────────────

  async bulkGenerateForProduct(
    companyId: string,
    productId: string,
    format: BarcodeFormat = 'code128',
  ) {
    const variants = await this.db
      .select({
        id: productVariants.id,
        title: productVariants.title,
        sku: productVariants.sku,
        barcode: productVariants.barcode,
      })
      .from(productVariants)
      .where(
        and(
          eq(productVariants.companyId, companyId),
          eq(productVariants.productId, productId),
        ),
      )
      .execute();

    if (!variants.length)
      throw new NotFoundException('No variants found for this product');

    const results = await Promise.allSettled(
      variants.map((v) => this.generateForVariant(companyId, v.id, format)),
    );

    const succeeded: GenerateBarcodeResult[] = [];
    const failed: { variantId: string; error: string }[] = [];

    results.forEach((r, idx) => {
      if (r.status === 'fulfilled') {
        succeeded.push(r.value);
      } else {
        failed.push({
          variantId: variants[idx].id,
          error: r.reason?.message ?? 'Unknown error',
        });
      }
    });

    await this.cache.bumpCompanyVersion(companyId);

    return {
      total: variants.length,
      skipped: 0,
      succeeded: succeeded.length,
      failed: failed.length,
      results: succeeded,
      errors: failed,
      // This path always regenerates every variant (no skipExisting
      // option), so "succeeded" already covers all of them.
      allVariantIds: succeeded.map((r) => r.variantId),
    };
  }

  // ─────────────────────────────────────────────────────────────
  // 9. Bulk generate barcodes for ALL variants in a store
  //    Skips variants that already have a barcode, deleted products, and
  //    bundles (a scan at the till never finds one)
  // ─────────────────────────────────────────────────────────────

  async bulkGenerateForStore(
    companyId: string,
    storeId: string,
    format: BarcodeFormat = 'code128',
    opts: { skipExisting?: boolean } = { skipExisting: true },
  ) {
    const query = this.db
      .select({
        id: productVariants.id,
        title: productVariants.title,
        sku: productVariants.sku,
        barcode: productVariants.barcode,
        productId: productVariants.productId,
      })
      .from(productVariants)
      .innerJoin(
        products,
        and(
          eq(products.companyId, productVariants.companyId),
          eq(products.id, productVariants.productId),
        ),
      )
      .where(
        and(
          eq(productVariants.companyId, companyId),
          eq(productVariants.storeId, storeId),
          eq(productVariants.isActive, true),
          isNull(productVariants.deletedAt),
          isNull(products.deletedAt),
          ne(products.productType, 'bundle'),
        ),
      );

    const variants = await query.execute();

    if (!variants.length)
      throw new NotFoundException('No active variants found for this store');

    // optionally skip variants that already have a barcode
    const toProcess = opts.skipExisting
      ? variants.filter((v) => !v.barcode?.trim())
      : variants;

    if (!toProcess.length) {
      // Every variant already had a barcode — nothing to generate, but the
      // caller (e.g. "Print all" in the barcodes modal) still needs to know
      // which variants have one so it isn't left with an empty result set
      // after a no-op run.
      return {
        total: variants.length,
        skipped: variants.length,
        succeeded: 0,
        failed: 0,
        results: [],
        errors: [],
        allVariantIds: variants.map((v) => v.id),
      };
    }

    // Process in batches of 20 to avoid overwhelming S3 + Playwright
    const BATCH_SIZE = 20;
    const succeeded: GenerateBarcodeResult[] = [];
    const failed: { variantId: string; error: string }[] = [];

    for (let i = 0; i < toProcess.length; i += BATCH_SIZE) {
      const batch = toProcess.slice(i, i + BATCH_SIZE);

      const batchResults = await Promise.allSettled(
        batch.map((v) => this.generateForVariant(companyId, v.id, format)),
      );

      batchResults.forEach((r, idx) => {
        if (r.status === 'fulfilled') {
          succeeded.push(r.value);
        } else {
          failed.push({
            variantId: batch[idx].id,
            error: r.reason?.message ?? 'Unknown error',
          });
        }
      });
    }

    await this.cache.bumpCompanyVersion(companyId);

    // Every variant that now has a barcode — newly generated this run, plus
    // whatever was already skipped for already having one. `results` only
    // carries the newly-generated ones (it includes barcode image data),
    // so callers that just need "everything printable" use this instead.
    const processedIds = new Set(toProcess.map((v) => v.id));
    const alreadyHadOne = variants
      .filter((v) => !processedIds.has(v.id))
      .map((v) => v.id);

    return {
      total: variants.length,
      skipped: variants.length - toProcess.length,
      succeeded: succeeded.length,
      failed: failed.length,
      results: succeeded,
      errors: failed,
      allVariantIds: [...succeeded.map((r) => r.variantId), ...alreadyHadOne],
    };
  }
}
