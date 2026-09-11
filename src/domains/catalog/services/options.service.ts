import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { and, eq, sql } from 'drizzle-orm';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import {
  companies,
  products,
  productOptions,
  productOptionValues,
  productVariants,
} from 'src/infrastructure/drizzle/schema';
import { CacheService } from 'src/infrastructure/cache/cache.service';
import { AuditLogService } from 'src/infrastructure/audit/audit-log.service';
import { User } from 'src/domains/iam/types/user.type';
import { CreateOptionInput } from '../input/options/create-option.type';
import { CreateOptionValueInput } from '../input/options/create-option-value.type';
import { UpdateOptionInput } from '../input/options/update-option.type';
import { UpdateOptionValueInput } from '../input/options/update-option-value.type';

@Injectable()
export class OptionsService {
  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly cache: CacheService,
    private readonly auditService: AuditLogService,
  ) {}

  // ----------------- Helpers -----------------

  async assertCompanyExists(companyId: string) {
    const company = await this.db.query.companies.findFirst({
      where: eq(companies.id, companyId),
    });

    if (!company) {
      throw new NotFoundException('Company not found');
    }

    return company;
  }

  async assertProductBelongsToCompany(companyId: string, productId: string) {
    const product = await this.db.query.products.findFirst({
      where: and(eq(products.companyId, companyId), eq(products.id, productId)),
    });

    if (!product) {
      throw new NotFoundException(`Product not found for company ${companyId}`);
    }

    return product;
  }

  async findOptionByIdOrThrow(companyId: string, optionId: string) {
    const option = await this.db.query.productOptions.findFirst({
      where: and(
        eq(productOptions.companyId, companyId),
        eq(productOptions.id, optionId),
      ),
    });

    if (!option) {
      throw new NotFoundException(
        `Product option not found for company ${companyId}`,
      );
    }

    return option;
  }

  async findOptionValueByIdOrThrow(companyId: string, valueId: string) {
    const value = await this.db.query.productOptionValues.findFirst({
      where: and(
        eq(productOptionValues.companyId, companyId),
        eq(productOptionValues.id, valueId),
      ),
    });

    if (!value) {
      throw new NotFoundException(
        `Product option value not found for company ${companyId}`,
      );
    }

    return value;
  }

  // ----------------- Options CRUD -----------------

  async getOptionsWithValues(companyId: string, productId: string) {
    await this.assertProductBelongsToCompany(companyId, productId);

    return this.cache.getOrSetVersioned(
      companyId,
      ['catalog', 'product', productId, 'options'],
      async () => {
        return this.db.query.productOptions.findMany({
          where: (fields, { and, eq }) =>
            and(
              eq(fields.companyId, companyId),
              eq(fields.productId, productId),
            ),
          with: {
            // The palette colour comes along so the admin can show the
            // real swatch beside each value instead of just its name.
            values: { with: { color: true } },
          },
        });
      },
    );
  }

  async createOption(
    companyId: string,
    productId: string,
    dto: CreateOptionInput,
    user?: User,
    ip?: string,
  ) {
    await this.assertCompanyExists(companyId);
    const product = await this.assertProductBelongsToCompany(
      companyId,
      productId,
    );

    // Reuse the option when it already exists rather than failing.
    //
    // The admin's "add an option" form always posts here, even when the
    // merchant is adding a value to an option they created earlier —
    // adding "Standard" to an existing Size hit
    // product_options_product_name_unique and 500'd, with the values
    // never reaching the option they belonged to.
    //
    // onConflictDoUpdate rather than doNothing: doNothing returns no row,
    // and the caller needs the id to attach values to.
    const [option] = await this.db
      .insert(productOptions)
      .values({
        companyId,
        productId,
        name: dto.name,
        position: dto.position ?? 1,
      })
      .onConflictDoUpdate({
        target: [productOptions.productId, productOptions.name],
        set: { updatedAt: new Date() },
      })
      .returning()
      .execute();

    await this.cache.bumpCompanyVersion(companyId);

    if (user && ip) {
      await this.auditService.logAction({
        action: 'create',
        entity: 'product_option',
        entityId: option.id,
        userId: user.id,
        ipAddress: ip,
        // Says "ensured", not "created": this now reuses an existing
        // option, so the log should not claim one was made each time a
        // merchant adds a value.
        details: 'Ensured product option',
        changes: {
          companyId,
          productId: product.id,
          optionId: option.id,
          name: option.name,
          position: option.position,
        },
      });
    }

    return option;
  }

  async updateOption(
    companyId: string,
    optionId: string,
    dto: UpdateOptionInput,
    user?: User,
    ip?: string,
  ) {
    const existing = await this.findOptionByIdOrThrow(companyId, optionId);

    const [updated] = await this.db
      .update(productOptions)
      .set({
        name: dto.name ?? existing.name,
        position: dto.position ?? existing.position,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(productOptions.companyId, companyId),
          eq(productOptions.id, optionId),
        ),
      )
      .returning()
      .execute();

    if (!updated) {
      throw new NotFoundException('Product option not found');
    }

    await this.cache.bumpCompanyVersion(companyId);

    if (user && ip) {
      await this.auditService.logAction({
        action: 'update',
        entity: 'product_option',
        entityId: updated.id,
        userId: user.id,
        ipAddress: ip,
        details: 'Updated product option',
        changes: {
          companyId,
          productId: existing.productId,
          optionId: updated.id,
          before: existing,
          after: updated,
        },
      });
    }

    return updated;
  }

  async deleteOption(
    companyId: string,
    optionId: string,
    user?: User,
    ip?: string,
  ) {
    const existing = await this.findOptionByIdOrThrow(companyId, optionId);

    await this.db.transaction(async (tx) => {
      // 1) Soft-delete variants generated with this option — a hard
      // delete here breaks any existing order_items/invoice_lines that
      // reference these variants (FK violation on the next invoice
      // resync, confirmed in production: an order whose variant was
      // hard-deleted here couldn't rebuild its invoice at all).
      const columnSql =
        existing.position === 1
          ? sql`${productVariants.option1}`
          : existing.position === 2
            ? sql`${productVariants.option2}`
            : sql`${productVariants.option3}`;

      await tx
        .update(productVariants)
        .set({ deletedAt: new Date(), isActive: false })
        .where(
          and(
            eq(productVariants.companyId, companyId),
            eq(productVariants.productId, existing.productId),
            sql`${columnSql} is not null`,
          ),
        )
        .execute();

      // 2) Delete option (FK cascade deletes option values)
      const [deleted] = await tx
        .delete(productOptions)
        .where(
          and(
            eq(productOptions.companyId, companyId),
            eq(productOptions.id, optionId),
          ),
        )
        .returning()
        .execute();

      if (!deleted) {
        throw new NotFoundException('Product option not found');
      }
    });

    await this.cache.bumpCompanyVersion(companyId);

    if (user && ip) {
      await this.auditService.logAction({
        action: 'delete',
        entity: 'product_option',
        entityId: optionId,
        userId: user.id,
        ipAddress: ip,
        details: 'Deleted product option (and disabled affected variants)',
        changes: {
          companyId,
          productId: existing.productId,
          optionId,
          name: existing.name,
          position: existing.position,
        },
      });
    }

    return { success: true, disabledVariantsForPosition: existing.position };
  }

  // ----------------- Option Values CRUD -----------------

  async createOptionValue(
    companyId: string,
    optionId: string,
    dto: CreateOptionValueInput,
    user?: User,
    ip?: string,
  ) {
    const option = await this.findOptionByIdOrThrow(companyId, optionId);

    const [value] = await this.db
      .insert(productOptionValues)
      .values({
        companyId,
        productOptionId: optionId,
        value: dto.value,
        position: dto.position ?? 1,
        productColorId: dto.productColorId ?? null,
      })
      .returning()
      .execute();

    await this.cache.bumpCompanyVersion(companyId);

    if (user && ip) {
      await this.auditService.logAction({
        action: 'create',
        entity: 'product_option_value',
        entityId: value.id,
        userId: user.id,
        ipAddress: ip,
        details: 'Created product option value',
        changes: {
          companyId,
          productId: option.productId,
          optionId,
          valueId: value.id,
          value: value.value,
          position: value.position,
        },
      });
    }

    return value;
  }

  async updateOptionValue(
    companyId: string,
    valueId: string,
    dto: UpdateOptionValueInput,
    user?: User,
    ip?: string,
  ) {
    const existing = await this.findOptionValueByIdOrThrow(companyId, valueId);

    const [updated] = await this.db
      .update(productOptionValues)
      .set({
        value: dto.value ?? existing.value,
        position: dto.position ?? existing.position,
        // `undefined` leaves the colour alone; an explicit null clears it.
        productColorId:
          dto.productColorId === undefined
            ? existing.productColorId
            : dto.productColorId,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(productOptionValues.companyId, companyId),
          eq(productOptionValues.id, valueId),
        ),
      )
      .returning()
      .execute();

    if (!updated) {
      throw new NotFoundException('Product option value not found');
    }

    await this.cache.bumpCompanyVersion(companyId);

    if (user && ip) {
      await this.auditService.logAction({
        action: 'update',
        entity: 'product_option_value',
        entityId: updated.id,
        userId: user.id,
        ipAddress: ip,
        details: 'Updated product option value',
        changes: {
          companyId,
          optionId: existing.productOptionId,
          valueId: updated.id,
          before: existing,
          after: updated,
        },
      });
    }

    return updated;
  }

  async deleteOptionValue(
    companyId: string,
    valueId: string,
    user?: User,
    ip?: string,
  ) {
    const existing = await this.findOptionValueByIdOrThrow(companyId, valueId);

    const [deleted] = await this.db
      .delete(productOptionValues)
      .where(
        and(
          eq(productOptionValues.companyId, companyId),
          eq(productOptionValues.id, valueId),
        ),
      )
      .returning()
      .execute();

    if (!deleted) {
      throw new NotFoundException('Product option value not found');
    }

    await this.cache.bumpCompanyVersion(companyId);

    if (user && ip) {
      await this.auditService.logAction({
        action: 'delete',
        entity: 'product_option_value',
        entityId: valueId,
        userId: user.id,
        ipAddress: ip,
        details: 'Deleted product option value',
        changes: {
          companyId,
          optionId: existing.productOptionId,
          valueId,
          value: existing.value,
        },
      });
    }

    return { success: true };
  }
}
