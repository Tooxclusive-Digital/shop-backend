import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { ProductsService } from '../services/products.service';
import { OptionsService } from '../services/options.service';
import { VariantsService } from '../services/variants.service';
import { CategoriesService } from '../services/categories.service';
import { User } from 'src/domains/iam/types/user.type';
import {
  parseClientCsv,
  ParsedClientProduct,
  ClientParseWarning,
} from './client-csv.parser';

export type ImportPlanEntry = {
  handle: string;
  name: string;
  category: string;
  subcategory?: string;
  /** Resolved from CATEGORY/SUBCATEGORY by name; empty when no match exists yet. */
  matchedCategoryNames: string[];
  unmatchedCategoryNames: string[];
  variantCount: number;
};

export type ImportSkip = {
  handle: string;
  name: string;
  reason: string;
};

export type ImportPlan = {
  storeId: string;
  willImport: ImportPlanEntry[];
  skipped: ImportSkip[];
  warnings: ClientParseWarning[];
  totals: {
    productsInFile: number;
    productsToImport: number;
    variantsToImport: number;
    productsSkipped: number;
    categoriesUnmatched: number;
  };
};

export type ImportResult = {
  importedProducts: number;
  importedVariants: number;
  skipped: ImportSkip[];
  failures: Array<{ handle: string; error: string }>;
  warnings: ClientParseWarning[];
};

@Injectable()
export class ProductImportService {
  private readonly logger = new Logger(ProductImportService.name);

  constructor(
    private readonly products: ProductsService,
    private readonly options: OptionsService,
    private readonly variants: VariantsService,
    private readonly categoriesService: CategoriesService,
  ) {}

  /**
   * Resolves a product's CATEGORY/SUBCATEGORY names against the store's
   * actual categories, most-specific first: subcategory match alone if the
   * subcategory row exists, else the top-level category. Matching is by
   * name, case-insensitive — the categories were created from this same
   * CSV's own vocabulary, so an exact (trimmed, case-folded) match is the
   * expected common case rather than a fuzzy one.
   */
  private async resolveCategoryLookup(
    companyId: string,
    storeId: string,
  ): Promise<Map<string, string>> {
    const rows = await this.categoriesService.getCategories(companyId, storeId);
    const byName = new Map<string, string>();
    for (const c of rows) {
      byName.set(c.name.trim().toLowerCase(), c.id);
    }
    return byName;
  }

  private matchCategoryIds(
    p: ParsedClientProduct,
    byName: Map<string, string>,
  ): { matched: string[]; matchedNames: string[]; unmatchedNames: string[] } {
    const wanted = [p.subcategory, p.category].filter(Boolean) as string[];
    const matched: string[] = [];
    const matchedNames: string[] = [];
    const unmatchedNames: string[] = [];

    for (const name of wanted) {
      const id = byName.get(name.trim().toLowerCase());
      if (id) {
        matched.push(id);
        matchedNames.push(name);
      } else {
        unmatchedNames.push(name);
      }
    }

    return { matched, matchedNames, unmatchedNames };
  }

  /**
   * Decides what happens to each product, without touching the database —
   * kept separate from the write for the same reason the Shopify importer
   * did: a preview that used different logic than the real import would be
   * worth very little.
   */
  async buildPlan(
    rows: Record<string, any>[],
    companyId: string,
    storeId: string,
  ): Promise<ImportPlan> {
    if (!rows?.length) throw new BadRequestException('No rows provided.');

    const { products, warnings } = parseClientCsv(rows);
    const byName = await this.resolveCategoryLookup(companyId, storeId);

    const willImport: ImportPlanEntry[] = [];
    const skipped: ImportSkip[] = [];
    let categoriesUnmatched = 0;

    for (const p of products) {
      if (!p.variants.length) {
        skipped.push({
          handle: p.handle,
          name: p.name,
          reason: 'No price rows found for this product.',
        });
        continue;
      }

      const { matchedNames, unmatchedNames } = this.matchCategoryIds(p, byName);
      if (unmatchedNames.length) categoriesUnmatched++;

      willImport.push({
        handle: p.handle,
        name: p.name,
        category: p.category,
        subcategory: p.subcategory,
        matchedCategoryNames: matchedNames,
        unmatchedCategoryNames: unmatchedNames,
        variantCount: p.variants.length,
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
        categoriesUnmatched,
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
    const { products } = parseClientCsv(rows);
    const plan = await this.buildPlan(rows, companyId, storeId);
    const byHandle = new Map(products.map((p) => [p.handle, p]));
    const byName = await this.resolveCategoryLookup(companyId, storeId);

    let importedProducts = 0;
    let importedVariants = 0;
    const failures: Array<{ handle: string; error: string }> = [];

    // Sequential on purpose, same reasoning as before: each product is
    // several writes, and one bad row should not race a dozen others when
    // the whole point of the run is to know precisely which handle failed.
    for (const entry of plan.willImport) {
      const parsed = byHandle.get(entry.handle);
      if (!parsed) continue;

      try {
        importedVariants += await this.importOne(
          companyId,
          storeId,
          parsed,
          byName,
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
    parsed: ParsedClientProduct,
    byName: Map<string, string>,
    user?: User,
    ip?: string,
  ): Promise<number> {
    const { matched: categoryIds } = this.matchCategoryIds(parsed, byName);

    // A product with neither a size nor a colour on any of its rows has
    // nothing to make an option out of — one plain variant, same as the
    // Shopify importer's "Default Title" case.
    const hasSize = parsed.variants.some((v) => v.size);
    const hasColour = parsed.variants.some((v) => v.colour);
    const isSingle = !hasSize && !hasColour && parsed.variants.length === 1;

    const first = parsed.variants[0];

    const product = await this.products.createProduct(
      companyId,
      {
        storeId,
        name: parsed.name,
        slug: parsed.handle,
        description: parsed.description,
        status: 'draft',
        productType: isSingle ? 'simple' : 'variable',
        categoryIds,
        metadata: {
          importedFrom: 'client-csv',
          sourceCategory: parsed.category,
          ...(parsed.subcategory
            ? { sourceSubcategory: parsed.subcategory }
            : {}),
        },
        ...(isSingle
          ? {
              regularPrice: first.regularPrice,
              salePrice: first.salePrice,
              weight: first.weight,
            }
          : {}),
      },
      user,
      ip,
    );

    if (isSingle) return 1;

    // Options carry the position variants' option1/option2 line up with —
    // Size first (if present), then colour — so they must exist before the
    // variants that reference them. Named "Color", not the file's
    // "COLOURS": admin's option presets and the storefront themes only
    // recognise "Color", and a "Colour" option never showed its picker.
    const optionNames: ('Size' | 'Color')[] = [];
    if (hasSize) optionNames.push('Size');
    if (hasColour) optionNames.push('Color');

    for (const [i, optName] of optionNames.entries()) {
      const option = await this.options.createOption(companyId, product.id, {
        name: optName,
        position: i + 1,
      });

      const seen = new Set<string>();
      for (const v of parsed.variants) {
        const value = optName === 'Size' ? v.size : v.colour;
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
      const option1 = hasSize ? v.size : hasColour ? v.colour : undefined;
      const option2 = hasSize && hasColour ? v.colour : undefined;

      await this.variants.createVariant(
        companyId,
        product.id,
        {
          storeId,
          title: [v.size, v.colour].filter(Boolean).join(' / '),
          option1,
          option2,
          regularPrice: v.regularPrice,
          salePrice: v.salePrice,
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
