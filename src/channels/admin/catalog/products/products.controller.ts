import {
  Body,
  Controller,
  Get,
  Ip,
  Param,
  Patch,
  Post,
  Delete,
  Query,
  SetMetadata,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { User } from 'src/domains/iam/types/user.type';
import { BaseController } from 'src/infrastructure/interceptor/base.controller';
import { ProductsService } from 'src/domains/catalog/services/products.service';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { ProductQueryDto } from './dto/product-query.dto';
import { CurrentUser } from '../../common/decorator/current-user.decorator';
import { mapProductToDetailResponse } from 'src/domains/catalog/mappers/product.mapper';
import { CreateProductDto, UpdateProductDto } from './dto';
import { ProductsReportService } from 'src/domains/reports/services/products-report.service';
import { BundleComponentsService } from 'src/domains/catalog/services/bundle-components.service';
import { UpdateBundleComponentsDto } from './dto/update-bundle-components.dto';
import { PlanGuard } from '../../common/guards/plan.guard';
import { ProductContentGenerationService } from 'src/domains/assistant/services/product-content-generation.service';
import { AI_GENERATION_CREDIT_COST } from 'src/domains/assistant/ai-credit-cost';
import { CreditService } from 'src/domains/subscriptions/credits/credits.service';
import { GenerateProductContentDto } from './dto/generate-product-content.dto';
import { ProductImportService } from 'src/domains/catalog/import/product-import.service';
import { FileParseInterceptor } from 'src/infrastructure/interceptor/file-parse.interceptor';
import { Audit } from '../../audit/audit.decorator';

@Controller('catalog/products')
@UseGuards(JwtAuthGuard)
export class ProductsController extends BaseController {
  constructor(
    private readonly productsService: ProductsService,
    private readonly productsReportService: ProductsReportService,
    private readonly bundleComponentsService: BundleComponentsService,
    private readonly planGuard: PlanGuard,
    private readonly productContentGeneration: ProductContentGenerationService,
    private readonly credits: CreditService,
    private readonly productImport: ProductImportService,
  ) {
    super();
  }

  // ----------------- List Products -----------------

  @Get('admin')
  @SetMetadata('permissions', ['products.catalog.read'])
  listProductsAdmin(
    @CurrentUser() user: User,
    @Query() query: ProductQueryDto,
  ) {
    return this.productsService.listProductsAdmin(user.companyId, query);
  }

  @Get()
  @SetMetadata('permissions', ['products.read'])
  async listProducts(
    @CurrentUser() user: User,
    @Query() query: ProductQueryDto,
  ) {
    const products = await this.productsService.listProducts(
      user.companyId,
      query.storeId!,
      query,
    );
    return products;
  }

  @Get('status-counts')
  @SetMetadata('permissions', ['products.catalog.read'])
  getStatusCounts(
    @CurrentUser() user: User,
    @Query('storeId') storeId?: string,
    @Query('search') search?: string,
    @Query('categoryId') categoryId?: string,
  ) {
    return this.productsService.getStatusCounts(user.companyId, {
      storeId,
      search,
      categoryId,
    });
  }

  @Get(':productId')
  @SetMetadata('permissions', ['products.read'])
  async getProduct(
    @CurrentUser() user: User,
    @Param('productId') productId: string,
  ) {
    const product = await this.productsService.getProductWithRelations(
      user.companyId,
      productId,
    );
    return mapProductToDetailResponse(product as any);
  }

  // Optional: product with relations (variants, options, images, categories)
  @Get(':productId/full')
  @UseGuards(JwtAuthGuard)
  @SetMetadata('permissions', ['products.read'])
  async getProductWithRelations(
    @CurrentUser() user: User,
    @Param('productId') productId: string,
  ) {
    const product = await this.productsService.getProductWithRelations(
      user.companyId,
      productId,
    );
    // You can have a separate mapper for "full" product if you want
    return mapProductToDetailResponse(product as any);
  }

  @Get(':productId/edit')
  @UseGuards(JwtAuthGuard)
  @SetMetadata('permissions', ['products.catalog.read'])
  async getProductForEdit(
    @CurrentUser() user: User,
    @Param('productId') productId: string,
  ) {
    return this.productsService.getProductForEdit(user.companyId, productId);
  }

  // ----------------- AI: Generate product content -----------------
  @Post('generate-content')
  // products.update alone — every role with products.create also has
  // products.update (confirmed across role definitions), but not vice
  // versa (e.g. staff), so gating on update covers both create and edit
  // flows without wrongly excluding update-only roles.
  @SetMetadata('permissions', ['products.update'])
  // Read-only (returns suggested copy, doesn't persist anything), same
  // plan gate as SEO generation since both are "AI content tools" at the
  // same tier. ThrottlerGuard must be applied explicitly here — see the
  // identical note on SeoController.
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  async generateContent(
    @CurrentUser() user: User,
    @Body() dto: GenerateProductContentDto,
  ) {
    await this.planGuard.assertFeature(user.companyId, 'seoGeneration');

    // Debit before the call, refund if it fails — same pattern as
    // campaign sends and SeoController. referenceId is a uuid column and
    // there's no real entity id yet at this point (the product hasn't
    // been created), so it's left null rather than passing dto.name —
    // referenceType already records which flow this transaction is for.
    await this.credits.debit(
      user.companyId,
      AI_GENERATION_CREDIT_COST,
      'ai',
      'product_content_generation',
      null,
    );

    try {
      return await this.productContentGeneration.generate(dto);
    } catch (err) {
      await this.credits.refund(
        user.companyId,
        AI_GENERATION_CREDIT_COST,
        'ai',
        'product_content_generation',
        null,
        `Generation failed: ${(err as Error).message}`,
      );
      throw err;
    }
  }

  // ----------------- Create Product (draft) -----------------
  @Post()
  @SetMetadata('permissions', ['products.create'])
  async createProduct(
    @CurrentUser() user: User,
    @Body() dto: CreateProductDto,
    @Ip() ip: string,
  ) {
    // Bundles are a Growth-plan feature. Simple/variable products aren't
    // gated, so this can't be a route-level decorator — only bundle
    // requests need the check.
    if (dto.productType === 'bundle') {
      await this.planGuard.assertFeature(user.companyId, 'bundles');
    }

    const product = await this.productsService.createProduct(
      user.companyId,
      dto,
      user,
      ip,
    );
    return mapProductToDetailResponse(product as any);
  }

  // ----------------- Update Product -----------------
  @Patch(':productId')
  @UseGuards(JwtAuthGuard)
  @SetMetadata('permissions', ['products.update'])
  async updateProduct(
    @CurrentUser() user: User,
    @Param('productId') productId: string,
    @Body() dto: UpdateProductDto,
    @Ip() ip: string,
  ) {
    const product = await this.productsService.updateProduct(
      user.companyId,
      productId,
      dto,
      user,
      ip,
    );
    return mapProductToDetailResponse(product as any);
  }

  // ----------------- Bundles -----------------
  // Options and variants of products being put in a bundle (?ids=a,b).
  @Get('bundle-item-options')
  @UseGuards(JwtAuthGuard)
  @SetMetadata('permissions', ['products.read'])
  async getBundleItemOptions(
    @CurrentUser() user: User,
    @Query('ids') ids?: string,
  ) {
    return this.bundleComponentsService.describeItems(
      user.companyId,
      String(ids ?? '')
        .split(',')
        .map((id) => id.trim())
        .filter(Boolean),
    );
  }

  @Get(':productId/bundle-components')
  @UseGuards(JwtAuthGuard)
  @SetMetadata('permissions', ['products.read'])
  async getBundleComponents(
    @CurrentUser() user: User,
    @Param('productId') productId: string,
  ) {
    return this.bundleComponentsService.getBundleComponents(
      user.companyId,
      productId,
    );
  }

  @Patch(':productId/bundle-components')
  @UseGuards(JwtAuthGuard)
  @SetMetadata('permissions', ['products.update'])
  async updateBundleComponents(
    @CurrentUser() user: User,
    @Param('productId') productId: string,
    @Body() dto: UpdateBundleComponentsDto,
    @Ip() ip: string,
  ) {
    await this.planGuard.assertFeature(user.companyId, 'bundles');

    return this.bundleComponentsService.setBundleComponents(
      user.companyId,
      productId,
      dto.items,
      {
        discountPercent: dto.discountPercent,
        priceMode: dto.priceMode,
        fixedPrice: dto.fixedPrice,
        sharedOptions: dto.sharedOptions,
      },
      user,
      ip,
    );
  }

  // ----------------- Delete Product (soft delete) -----------------
  @Delete(':productId')
  @SetMetadata('permissions', ['products.delete'])
  async deleteProduct(
    @CurrentUser() user: User,
    @Param('productId') productId: string,
    @Ip() ip: string,
  ) {
    await this.productsService.deleteProduct(
      user.companyId,
      productId,
      user,
      ip,
    );
    return { success: true };
  }

  // ----------------- Reports -----------------
  @Get('export-products')
  @SetMetadata('permissions', ['products.catalog.read'])
  async exportProducts(
    @CurrentUser() user: User,
    @Query('format') format: 'csv' | 'excel' = 'csv',
    @Query('storeId') storeId?: string,
    @Query('status') status?: string,
    @Query('includeMetaJson') includeMetaJson?: string,
  ) {
    const res = await this.productsReportService.exportProductsToS3(
      user.companyId,
      { format, storeId, status, includeMetaJson: includeMetaJson === 'true' },
    );
    return { url: res?.url ?? null };
  }

  // ----------------- Bulk import (client catalogue CSV) -----------------

  /**
   * Previews an import without writing anything.
   *
   * Returns the same category matches and skip decisions the real import
   * will make, to be confirmed before committing — including which
   * CATEGORY/SUBCATEGORY names in the file have no matching category yet,
   * since those products would otherwise land uncategorised.
   *
   * maxRows is well above the row count of a typical catalogue export:
   * these files run one row per variant, so a few hundred products is
   * already several thousand rows.
   */
  @Post('import/:storeId/dry-run')
  @SetMetadata('permissions', ['products.create'])
  @UseInterceptors(FileParseInterceptor({ field: 'file', maxRows: 10000 }))
  dryRunImport(
    @Body() rows: any[],
    @CurrentUser() user: User,
    @Param('storeId') storeId: string,
  ) {
    return this.productImport.buildPlan(rows, user.companyId, storeId);
  }

  @Post('import/:storeId')
  @SetMetadata('permissions', ['products.create'])
  @Audit({ action: 'Product Bulk Import', entity: 'Products' })
  @UseInterceptors(FileParseInterceptor({ field: 'file', maxRows: 10000 }))
  importProducts(
    @Body() rows: any[],
    @CurrentUser() user: User,
    @Param('storeId') storeId: string,
    @Ip() ip: string,
  ) {
    return this.productImport.importProducts(
      user.companyId,
      storeId,
      rows,
      user,
      ip,
    );
  }
}
