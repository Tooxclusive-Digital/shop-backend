import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { ProductsService } from '../services/products.service';
import { OptionsService } from '../services/options.service';
import { VariantsService } from '../services/variants.service';
import { User } from 'src/channels/admin/common/types/user.type';
import {
  parseShopifyCsv,
  ParsedProduct,
  ParseWarning,
} from './shopify-csv.parser';

export type ImportPlanEntry = {
  handle: string;
  title: string;
  /** What the product will be created as, which is not always its Shopify status. */
  status: 'draft' | 'active';
  variantCount: number;
  optionNames: string[];
};

export type ImportSkip = {
  handle: string;
  title: string;
  reason: string;
};

export type ImportPlan = {
  storeId: string;
  willImport: ImportPlanEntry[];
  skipped: ImportSkip[];
  warnings: ParseWarning[];
  totals: {
    productsInFile: number;
    productsToImport: number;
    variantsToImport: number;
    productsSkipped: number;
    imageOnlyRowsIgnored: number;
  };
};

export type ImportResult = {
  importedProducts: number;
  importedVariants: number;
  skipped: ImportSkip[];
  failures: Array<{ handle: string; error: string }>;
  warnings: ParseWarning[];
};

@Injectable()
export class ProductImportService {
  private readonly logger = new Logger(ProductImportService.name);

  constructor(
    private readonly products: ProductsService,
    private readonly options: OptionsService,
    private readonly variants: VariantsService,
  ) {}

  /**
   * Decides what happens to each product, without touching the database.
   *
   * Kept separate from the write so the same rules produce the preview and
   * the import — a dry run that used different logic would be worth very
   * little.
   */
  buildPlan(rows: Record<string, any>[], storeId: string): ImportPlan {
    if (!rows?.length) throw new BadRequestException('No rows provided.');

    const { products, warnings, imageOnlyRows } = parseShopifyCsv(rows);

    const willImport: ImportPlanEntry[] = [];
    const skipped: ImportSkip[] = [];

    for (const p of products) {
      // Shopify drafts are unfinished work, not catalogue — they include the
      // "Untitled Jul22_12:47:59" scratch rows.
      if (p.status === 'draft') {
        skipped.push({
          handle: p.handle,
          title: p.title,
          reason: 'Draft in Shopify',
        });
        continue;
      }

      // Archived means retired from sale; importing it would resurrect it.
      if (p.status === 'archived') {
        skipped.push({
          handle: p.handle,
          title: p.title,
          reason: 'Archived in Shopify',
        });
        continue;
      }

      // Published is storefront visibility, not whether the product is real:
      // plenty of active products are simply toggled off. They come in as
      // drafts so nothing appears on the storefront that was hidden before,
      // and nothing real is silently dropped from the migration.
      willImport.push({
        handle: p.handle,
        title: p.title,
        status: p.published ? 'active' : 'draft',
        variantCount: p.variants.length,
        optionNames: p.optionNames,
      });
    }

    return {
      storeId,
      willImport,
      skipped,
      warnings,
      totals: {
        productsInFile: products.length,
        productsToImport: willImport.length,
        variantsToImport: willImport.reduce((n, p) => n + p.variantCount, 0),
        productsSkipped: skipped.length,
        imageOnlyRowsIgnored: imageOnlyRows,
      },
    };
  }

  async importProducts(
    companyId: string,
    storeId: string,
    rows: Record<string, any>[],
    user?: User,
    ip?: string,
  ): Promise<ImportResult> {
    const { products } = parseShopifyCsv(rows);
    const plan = this.buildPlan(rows, storeId);
    const byHandle = new Map(products.map((p) => [p.handle, p]));

    let importedProducts = 0;
    let importedVariants = 0;
    const failures: Array<{ handle: string; error: string }> = [];

    // Sequential on purpose. Each product is several writes, and a failure
    // part-way through one should not be racing a dozen others — a slower
    // import that reports precisely which handle failed is worth more here
    // than a fast one that half-succeeds.
    for (const entry of plan.willImport) {
      const parsed = byHandle.get(entry.handle);
      if (!parsed) continue;

      try {
        importedVariants += await this.importOne(
          companyId,
          storeId,
          parsed,
          entry.status,
          user,
          ip,
        );
        importedProducts++;
      } catch (err: any) {
        this.logger.error(
          `[ProductImport] ${entry.handle} failed: ${err?.message}`,
        );
        failures.push({
          handle: entry.handle,
          error: err?.message ?? 'Unknown error',
        });
      }
    }

    return {
      importedProducts,
      importedVariants,
      skipped: plan.skipped,
      failures,
      warnings: plan.warnings,
    };
  }

  private async importOne(
    companyId: string,
    storeId: string,
    parsed: ParsedProduct,
    status: 'draft' | 'active',
    user?: User,
    ip?: string,
  ): Promise<number> {
    // A single option named "Title" with the value "Default Title" is how
    // Shopify represents "no options at all", so it becomes a simple
    // product rather than a variable one with a meaningless dropdown.
    const isSingle =
      parsed.optionNames.length <= 1 &&
      parsed.variants.length === 1 &&
      /^default title$/i.test(parsed.variants[0].option1 ?? '');

    const first = parsed.variants[0];

    const product = await this.products.createProduct(
      companyId,
      {
        storeId,
        name: parsed.title,
        slug: parsed.handle,
        // Explicit: createProduct defaults to 'draft', which would undo the
        // published→active decision made in the plan.
        status,
        productType: isSingle ? 'simple' : 'variable',
        metadata: {
          importedFrom: 'shopify',
          shopifyHandle: parsed.handle,
          ...(parsed.vendor ? { shopifyVendor: parsed.vendor } : {}),
        },
        ...(isSingle
          ? { regularPrice: first.regularPrice, weight: first.weight }
          : {}),
      },
      user,
      ip,
    );

    if (isSingle) return 1;

    // Options carry the position that variants' option1..3 line up with, so
    // they must exist before the variants that reference them.
    for (const [i, name] of parsed.optionNames.entries()) {
      const option = await this.options.createOption(companyId, product.id, {
        name,
        position: i + 1,
      });

      const seen = new Set<string>();
      for (const v of parsed.variants) {
        const value = [v.option1, v.option2, v.option3][i];
        if (!value || seen.has(value)) continue;
        seen.add(value);
        await this.options.createOptionValue(companyId, option.id, {
          value,
          position: seen.size,
        });
      }
    }

    let count = 0;
    for (const v of parsed.variants) {
      await this.variants.createVariant(
        companyId,
        product.id,
        {
          storeId,
          title: [v.option1, v.option2, v.option3].filter(Boolean).join(' / '),
          option1: v.option1,
          option2: v.option2,
          option3: v.option3,
          regularPrice: v.regularPrice,
          weight: v.weight,
        },
        user,
        ip,
      );
      count++;
    }

    return count;
  }
}
