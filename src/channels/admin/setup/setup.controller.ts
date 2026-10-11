import {
  Body,
  Controller,
  Get,
  Post,
  Query,
  SetMetadata,
  UseGuards,
} from '@nestjs/common';
import { User } from 'src/domains/iam/types/user.type';
import { SetupCreateStoreAndDomainDto } from './dto/setup-store.dto';
import { SetupService } from 'src/domains/setup/setup.service';
import { CurrentUser } from '../common/decorator/current-user.decorator';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { Inject } from '@nestjs/common';
import { db as DbType } from 'src/infrastructure/drizzle/types/drizzle';
import { storeDomains } from 'src/infrastructure/drizzle/schema';
import { and, eq, isNull } from 'drizzle-orm';
import { isReservedDomain } from 'src/domains/commerce/stores/reserved-subdomains';

@Controller('setup')
export class SetupController {
  constructor(
    private readonly setupService: SetupService,
    @Inject(DRIZZLE) private readonly db: DbType,
  ) {}

  @Get('check-domain')
  async checkDomain(@Query('domain') domain: string) {
    if (!domain) return { available: false };
    // Reserved names read as taken: the form shows the same "not available".
    if (isReservedDomain(domain)) return { available: false };
    const [existing] = await this.db
      .select({ id: storeDomains.id })
      .from(storeDomains)
      .where(
        and(
          eq(storeDomains.domain, domain.toLowerCase().trim()),
          isNull(storeDomains.deletedAt),
        ),
      )
      .limit(1);
    return { available: !existing };
  }

  /**
   * Step 1: create store + domains + draft override (default base + default theme)
   */
  @Post('store')
  @UseGuards(JwtAuthGuard)
  @SetMetadata('permissions', ['setup.create'])
  createStoreWithDomains(
    @CurrentUser() user: User,
    @Body() dto: SetupCreateStoreAndDomainDto,
  ) {
    return this.setupService.createStoreWithDomains(user.companyId, dto, user);
  }

  /**
   * Completion: user can skip theme and continue later.
   */
  @Post('complete')
  @UseGuards(JwtAuthGuard)
  @SetMetadata('permissions', ['setup.complete'])
  markSetupCompleted(@CurrentUser() user: User) {
    return this.setupService.markSetupCompleted(user.id);
  }
}
