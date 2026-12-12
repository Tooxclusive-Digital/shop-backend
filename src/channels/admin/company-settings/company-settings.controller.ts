import {
  BadRequestException,
  Controller,
  Get,
  Post,
  Body,
  UseGuards,
  Patch,
  Query,
  Headers,
  Param,
  ParseUUIDPipe,
} from '@nestjs/common';
import { MarkOnboardingStepDto } from './dto/mark-onboarding-step.dto';
import { SetPluginDto } from './dto/set-plugin.dto';
import { SetPluginStoreDto } from './dto/set-plugin-store.dto';
import { User } from 'src/domains/iam/types/user.type';
import { BaseController } from 'src/infrastructure/interceptor/base.controller';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { CompanySettingsService } from 'src/domains/company-settings/company-settings.service';
import {
  isPluginKey,
  pluginsForClient,
  type PluginKey,
} from 'src/domains/company-settings/plugins.registry';
import { CurrentUser } from '../common/decorator/current-user.decorator';

@Controller('company-settings')
@UseGuards(JwtAuthGuard)
export class CompanySettingsController extends BaseController {
  constructor(private readonly companySettingsService: CompanySettingsService) {
    super();
  }

  @Post('sync')
  syncAllCompanyPermissions() {
    return this.companySettingsService.syncAllCompanySettings();
  }

  @Get('onboarding')
  async getOnboardingChecklist(@CurrentUser() user: User) {
    return this.companySettingsService.getOnboardingChecklist(user.companyId);
  }

  @Post('onboarding/step')
  async markOnboardingStep(
    @CurrentUser() user: User,
    @Body() body: MarkOnboardingStepDto,
  ) {
    await this.companySettingsService.markOnboardingStep(
      user.companyId,
      body.step,
      body.value ?? true,
    );

    return { success: true };
  }

  @Get('payments')
  async getPaymentSettings(@CurrentUser() user: User) {
    return this.companySettingsService.getPaymentSettings(user.companyId);
  }

  @Get('security')
  async getSecuritySettings(@CurrentUser() user: User) {
    return this.companySettingsService.getSecuritySettings(user.companyId);
  }

  @Get('checkout')
  async getCheckoutSettings(@CurrentUser() user: User) {
    return this.companySettingsService.getCheckoutSettings(user.companyId);
  }

  // Generic single-key read — the four prefix-based endpoints above
  // (onboarding/payments/security/checkout) predate this; a key like
  // billing.invoicing_enabled doesn't have its own dedicated bundle
  // worth building, so this covers it and any future one-off flag.
  @Get('key')
  async getSettingByKey(@CurrentUser() user: User, @Query('key') key: string) {
    const value = await this.companySettingsService.getSetting(
      user.companyId,
      key,
    );
    return { key, value };
  }

  @Patch()
  async updateSetting(
    @CurrentUser() user: User,
    @Body() body: { key: string; value: string },
  ) {
    // plugins.* is not writable here. The dedicated endpoint below runs
    // the in-use guard before turning one off; letting this generic
    // setter reach the same keys would make that guard decorative,
    // since a client could just write the key directly.
    if (body.key?.startsWith('plugins.')) {
      throw new BadRequestException(
        'Use PATCH /company-settings/plugins to change a plugin.',
      );
    }

    await this.companySettingsService.setSetting(
      user.companyId,
      body.key,
      body.value,
    );
  }

  // ── Plugins ────────────────────────────────────────────────────────

  /**
   * Every plugin with its state and how much would break if it were
   * turned off — the Features screen disables a toggle and says why,
   * rather than letting the merchant tap it and get an error back.
   */
  @Get('plugins')
  async getPlugins(
    @CurrentUser() user: User,
    @Headers('user-agent') userAgent?: string,
  ) {
    // The app only gets the plugins its version can show (see
    // pluginsForClient); the admin gets them all.
    return pluginsForClient(
      await this.companySettingsService.getPluginsWithUsage(user.companyId),
      userAgent,
    );
  }

  /**
   * Turning a plugin on is always safe. Turning one off is refused by
   * the service while something a customer can still see depends on it,
   * which surfaces here as a 409 the UI shows verbatim.
   */
  @Patch('plugins')
  async setPlugin(@CurrentUser() user: User, @Body() body: SetPluginDto) {
    await this.companySettingsService.setPlugin(
      user.companyId,
      body.key,
      body.enabled,
    );

    return { success: true };
  }

  /** A plugin turned on store by store: each store and its choices. */
  @Get('plugins/:key/stores')
  getPluginStores(@CurrentUser() user: User, @Param('key') key: string) {
    return this.companySettingsService.getPluginStores(
      user.companyId,
      this.pluginKey(key),
    );
  }

  /** Switch it on or off at one store, or set the store's minimum. */
  @Patch('plugins/:key/stores/:storeId')
  setPluginStore(
    @CurrentUser() user: User,
    @Param('key') key: string,
    @Param('storeId', ParseUUIDPipe) storeId: string,
    @Body() body: SetPluginStoreDto,
  ) {
    return this.companySettingsService.setPluginStore(
      user.companyId,
      this.pluginKey(key),
      storeId,
      body,
    );
  }

  private pluginKey(key: string): PluginKey {
    if (!isPluginKey(key)) throw new BadRequestException('Unknown plugin.');
    return key;
  }
}
