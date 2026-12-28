// src/modules/storefront-config/storefront-config.controller.ts
import {
  Body,
  Controller,
  Delete,
  Get,
  Ip,
  Param,
  Patch,
  Post,
  Query,
  SetMetadata,
  UseGuards,
} from '@nestjs/common';
import { BaseController } from 'src/infrastructure/interceptor/base.controller';
import { User } from 'src/domains/iam/types/user.type';

// ✅ DTOs
import { CreateBaseDto, UpdateBaseDto } from './dto/base-theme.dto';
import { CreateThemeDto, UpdateThemeDto } from './dto/theme.dto';
import { SetStorefrontPausedDto } from './dto/set-storefront-paused.dto';
import { UpsertStorefrontOverrideDto } from './dto/upsert-storefront-override.dto';
import { StorefrontConfigService } from 'src/domains/storefront-config/services/storefront-config.service';
import { BaseThemeAdminService } from 'src/domains/storefront-config/services/base-theme-admin.service';
import { StorefrontOverrideService } from 'src/domains/storefront-config/services/storefront-override.service';
import { StorefrontPreviewTokenService } from 'src/domains/storefront-config/services/storefront-preview-token.service';
import { AnnouncementResultsService } from 'src/domains/storefront-config/services/announcement-results.service';
import { CurrentUser } from '../common/decorator/current-user.decorator';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';

@Controller('storefront-config')
@UseGuards(JwtAuthGuard)
export class StorefrontConfigController extends BaseController {
  constructor(
    private readonly runtime: StorefrontConfigService,
    private readonly overrides: StorefrontOverrideService,
    private readonly admin: BaseThemeAdminService,
    private readonly previewTokens: StorefrontPreviewTokenService,
    private readonly announcementResults: AnnouncementResultsService,
  ) {
    super();
  }

  @Get('admin/stores/:storeId/config')
  @SetMetadata('permissions', ['stores.read'])
  async getAdminResolvedConfig(
    @CurrentUser() user: User,
    @Param('storeId') storeId: string,
    @Query('mode') mode?: 'draft' | 'published',
  ) {
    return this.runtime.getResolvedByStoreId(storeId, {
      overrideStatus: mode === 'draft' ? 'draft' : 'published',
    });
  }

  @Get('admin/stores/:storeId/preview-token')
  @SetMetadata('permissions', ['stores.read'])
  async getDraftPreviewToken(
    @CurrentUser() user: User,
    @Param('storeId') storeId: string,
  ) {
    return { token: this.previewTokens.sign(storeId) };
  }

  /* ===================================================================== */
  /* STORE OVERRIDES                                                 */
  /* ===================================================================== */

  @Get('admin/stores/:storeId/override')
  @SetMetadata('permissions', ['stores.read'])
  async getStorePublishedOverride(
    @CurrentUser() user: User,
    @Param('storeId') storeId: string,
    @Query('status') status?: 'draft' | 'published',
  ) {
    return this.overrides.getOverride(
      user.companyId,
      storeId,
      status === 'draft' ? 'draft' : 'published',
    );
  }

  @Patch('admin/stores/:storeId/override')
  @SetMetadata('permissions', ['stores.update'])
  async upsertStoreOverride(
    @CurrentUser() user: User,
    @Param('storeId') storeId: string,
    @Body() dto: UpsertStorefrontOverrideDto,
  ) {
    return this.overrides.upsertOverride(user.companyId, storeId, dto);
  }

  @Post('admin/stores/:storeId/override/publish')
  @SetMetadata('permissions', ['stores.update'])
  async publishStoreOverride(
    @CurrentUser() user: User,
    @Param('storeId') storeId: string,
  ) {
    return this.overrides.publishDraft(user.companyId, storeId);
  }

  /** Takes the online shop offline, or opens it again. */
  @Post('admin/stores/:storeId/paused')
  @SetMetadata('permissions', ['stores.update'])
  async setStorefrontPaused(
    @CurrentUser() user: User,
    @Param('storeId') storeId: string,
    @Body() dto: SetStorefrontPausedDto,
    @Ip() ip: string,
  ) {
    return this.overrides.setPaused(user, storeId, dto.paused, ip);
  }

  /* ===================================================================== */
  /* ADMIN: BASES (global; companyId comes from user for cache scoping)     */
  /* ===================================================================== */

  @Post('admin/bases')
  @SetMetadata('permissions', ['stores.update'])
  async createBase(@Body() dto: CreateBaseDto) {
    return this.admin.createBase(dto);
  }

  @Get('admin/bases')
  @SetMetadata('permissions', ['stores.read'])
  async listBases(@Query('activeOnly') activeOnly?: string) {
    return this.admin.listBases({
      activeOnly: activeOnly === 'true',
    });
  }

  @Get('admin/bases/:baseId')
  @SetMetadata('permissions', ['stores.read'])
  async getBase(@Param('baseId') baseId: string) {
    return this.admin.getBaseById(baseId);
  }

  @Patch('admin/bases/:baseId')
  @SetMetadata('permissions', ['stores.update'])
  async updateBase(
    @CurrentUser() user: User,
    @Param('baseId') baseId: string,
    @Body() dto: UpdateBaseDto,
  ) {
    return this.admin.updateBase(baseId, dto);
  }

  @Delete('admin/bases/:baseId')
  @SetMetadata('permissions', ['stores.update'])
  async deleteBase(@Param('baseId') baseId: string) {
    return this.admin.deleteBase(baseId);
  }

  /* ===================================================================== */
  /* ADMIN: THEMES (companyId always from CurrentUser)                      */
  /* ===================================================================== */

  @UseGuards(JwtAuthGuard)
  @Post('admin/themes')
  @SetMetadata('permissions', ['stores.update'])
  async createTheme(@CurrentUser() user: User, @Body() dto: CreateThemeDto) {
    return this.admin.createTheme(user.companyId, dto);
  }

  @UseGuards(JwtAuthGuard)
  @Get('admin/themes')
  @SetMetadata('permissions', ['stores.read'])
  async listThemes(
    @CurrentUser() user: User,
    @Query('key') key?: string,
    @Query('storeId') storeId?: string,
    @Query('activeOnly') activeOnly?: string,
    @Query('scope') scope?: 'global' | 'company',
    @Query('galleryOnly') galleryOnly?: string,
  ) {
    return this.admin.listThemes(user.companyId, {
      key,
      activeOnly: activeOnly === 'true',
      scope,
      galleryOnly: galleryOnly === 'true',
    });
  }

  @UseGuards(JwtAuthGuard)
  @Get('admin/themes/:themeId')
  @SetMetadata('permissions', ['stores.read'])
  async getTheme(@CurrentUser() user: User, @Param('themeId') themeId: string) {
    return this.admin.getThemeById(user.companyId, themeId);
  }

  @UseGuards(JwtAuthGuard)
  @Patch('admin/themes/:themeId')
  @SetMetadata('permissions', ['stores.update'])
  async updateTheme(
    @CurrentUser() user: User,
    @Param('themeId') themeId: string,
    @Body() dto: UpdateThemeDto,
  ) {
    return this.admin.updateTheme(user.companyId, themeId, dto);
  }

  @UseGuards(JwtAuthGuard)
  @Delete('admin/themes/:themeId')
  @SetMetadata('permissions', ['stores.update'])
  async deleteTheme(
    @CurrentUser() user: User,
    @Param('themeId') themeId: string,
  ) {
    return this.admin.deleteTheme(user.companyId, themeId);
  }

  @UseGuards(JwtAuthGuard)
  @Get('admin/stores/:storeId/theme-status')
  async getStoreThemeStatus(
    @CurrentUser() user: User,
    @Param('storeId') storeId: string,
  ) {
    return this.overrides.getStorefrontOverrideStatus(user.companyId, storeId);
  }

  /** Views, clicks, code copies and code uses for each announcement. */
  @Get('admin/stores/:storeId/announcements/results')
  @SetMetadata('permissions', ['stores.read'])
  async getAnnouncementResults(
    @CurrentUser() user: User,
    @Param('storeId') storeId: string,
  ) {
    return this.announcementResults.results(user.companyId, storeId);
  }
}
