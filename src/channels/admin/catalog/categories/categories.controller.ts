// src/modules/catalog/controllers/categories.controller.ts
import {
  Body,
  Controller,
  Get,
  Ip,
  Param,
  Patch,
  Post,
  Delete,
  Put,
  SetMetadata,
  UseGuards,
  Query,
  BadRequestException,
} from '@nestjs/common';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { User } from 'src/domains/iam/types/user.type';
import { BaseController } from 'src/infrastructure/interceptor/base.controller';
import { CategoriesService } from 'src/domains/catalog/services/categories.service';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { CurrentUser } from '../../common/decorator/current-user.decorator';
import { PlanGuard } from '../../common/guards/plan.guard';
import { CategoryContentGenerationService } from 'src/domains/assistant/services/category-content-generation.service';
import { AI_GENERATION_CREDIT_COST } from 'src/domains/assistant/ai-credit-cost';
import { CreditService } from 'src/domains/subscriptions/credits/credits.service';
import {
  AssignCategoriesDto,
  CreateCategoryDto,
  UpdateCategoryDto,
  GenerateCategoryContentDto,
} from './dto';

@Controller('catalog')
@UseGuards(JwtAuthGuard)
export class CategoriesController extends BaseController {
  constructor(
    private readonly categoriesService: CategoriesService,
    private readonly planGuard: PlanGuard,
    private readonly categoryContentGeneration: CategoryContentGenerationService,
    private readonly credits: CreditService,
  ) {
    super();
  }

  // ----------------- AI: Generate collection content -----------------
  @Post('categories/generate-content')
  // categories.update alone — same reasoning as ProductsController: every
  // role with categories.create also has categories.update.
  @SetMetadata('permissions', ['categories.update'])
  // Read-only (returns suggested copy, doesn't persist anything), same
  // plan gate/throttle shape as ProductsController.generateContent.
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  async generateContent(
    @CurrentUser() user: User,
    @Body() dto: GenerateCategoryContentDto,
  ) {
    await this.planGuard.assertFeature(user.companyId, 'seoGeneration');

    // Debit before the call, refund if it fails — same pattern as
    // campaign sends, SeoController, and ProductsController. referenceId
    // is a uuid column and there's no real entity id yet (the category
    // hasn't been created), so it's left null rather than passing
    // dto.name — referenceType already records which flow this is for.
    await this.credits.debit(
      user.companyId,
      AI_GENERATION_CREDIT_COST,
      'ai',
      'category_content_generation',
      null,
    );

    try {
      return await this.categoryContentGeneration.generate(dto);
    } catch (err) {
      await this.credits.refund(
        user.companyId,
        AI_GENERATION_CREDIT_COST,
        'ai',
        'category_content_generation',
        null,
        `Generation failed: ${(err as Error).message}`,
      );
      throw err;
    }
  }

  @Get('categories')
  @SetMetadata('permissions', ['categories.read'])
  async getCategories(
    @CurrentUser() user: User,
    @Query('storeId') storeId?: string,
  ) {
    return this.categoriesService.getCategories(
      user.companyId,
      storeId ?? null,
    );
  }

  @Post('categories')
  @SetMetadata('permissions', ['categories.create'])
  async createCategory(
    @CurrentUser() user: User,
    @Body() dto: CreateCategoryDto,
    @Ip() ip: string,
  ) {
    return this.categoriesService.createCategory(user.companyId, dto, user, ip);
  }

  @Patch('categories/:categoryId')
  @SetMetadata('permissions', ['categories.update'])
  async updateCategory(
    @CurrentUser() user: User,
    @Param('categoryId') categoryId: string,
    @Body() dto: UpdateCategoryDto,
    @Ip() ip: string,
  ) {
    return this.categoriesService.updateCategory(
      user.companyId,
      categoryId,
      dto,
      user,
      ip,
    );
  }

  @Delete('categories/:categoryId')
  @SetMetadata('permissions', ['categories.delete'])
  async deleteCategory(
    @CurrentUser() user: User,
    @Param('categoryId') categoryId: string,
    @Ip() ip: string,
  ) {
    return this.categoriesService.deleteCategory(
      user.companyId,
      categoryId,
      user,
      ip,
    );
  }

  // ----------------- Product ↔ Categories mapping -----------------
  @Get('products/:productId/categories')
  @SetMetadata('permissions', ['categories.read'])
  async getProductCategories(
    @CurrentUser() user: User,
    @Param('productId') productId: string,
  ) {
    return this.categoriesService.getProductCategories(
      user.companyId,
      productId,
    );
  }

  @Put('products/:productId/categories')
  @SetMetadata('permissions', ['categories.update'])
  async assignCategoriesToProduct(
    @CurrentUser() user: User,
    @Param('productId') productId: string,
    @Body() dto: AssignCategoriesDto,
    @Ip() ip: string,
  ) {
    return this.categoriesService.assignCategoriesToProduct(
      user.companyId,
      productId,
      dto,
      user,
      ip,
    );
  }

  @Get('categories/admin')
  @SetMetadata('permissions', ['categories.catalog.read'])
  async listCategoriesAdmin(
    @CurrentUser() user: User,
    @Query('storeId') storeId?: string,
  ) {
    if (!storeId) {
      return [];
    }
    return this.categoriesService.listCategoriesAdmin(user.companyId, storeId);
  }

  @Get('categories/:categoryId/admin')
  @SetMetadata('permissions', ['categories.catalog.read'])
  async getCategoryAdmin(
    @CurrentUser() user: User,
    @Param('categoryId') categoryId: string,
    @Query('storeId') storeId?: string,
  ) {
    if (!storeId) {
      return [];
    }
    return this.categoriesService.getCategoryAdmin(
      user.companyId,
      storeId,
      categoryId,
    );
  }

  @Get('categories/:categoryId/products/admin')
  @SetMetadata('permissions', ['categories.catalog.read'])
  async listCategoryProductsAdmin(
    @CurrentUser() user: User,
    @Param('categoryId') categoryId: string,
    @Query('storeId') storeId?: string,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
    @Query('search') search?: string,
  ) {
    if (!storeId) {
      throw new BadRequestException('storeId is required');
    }

    return this.categoriesService.getCategoryAdminWithProducts(
      user.companyId,
      storeId,
      categoryId,
      {
        limit: limit ? Number(limit) : undefined,
        offset: offset ? Number(offset) : undefined,
        search: search ?? undefined,
      },
    );
  }

  @Patch('categories/:categoryId/products/reorder')
  @SetMetadata('permissions', ['categories.update'])
  async reorderCategoryProducts(
    @CurrentUser() user: User,
    @Param('categoryId') categoryId: string,
    @Body()
    body: {
      items: { productId: string; position: number; pinned?: boolean }[];
    },
  ) {
    return this.categoriesService.reorderCategoryProducts(
      user.companyId,
      categoryId,
      body.items ?? [],
    );
  }
}
