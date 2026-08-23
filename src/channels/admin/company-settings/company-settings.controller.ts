import {
  Controller,
  Get,
  Post,
  Body,
  UseGuards,
  Patch,
  Query,
} from '@nestjs/common';
import { MarkOnboardingStepDto } from './dto/mark-onboarding-step.dto';
import { User } from 'src/channels/admin/common/types/user.type';
import { BaseController } from 'src/infrastructure/interceptor/base.controller';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { CompanySettingsService } from 'src/domains/company-settings/company-settings.service';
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
    await this.companySettingsService.setSetting(
      user.companyId,
      body.key,
      body.value,
    );
  }
}
