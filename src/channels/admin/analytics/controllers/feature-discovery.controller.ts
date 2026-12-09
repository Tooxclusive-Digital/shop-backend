import {
  BadRequestException,
  Controller,
  Get,
  Query,
  UseGuards,
} from '@nestjs/common';
import { User } from 'src/domains/iam/types/user.type';
import { BaseController } from 'src/infrastructure/interceptor/base.controller';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { CurrentUser } from '../../common/decorator/current-user.decorator';
import { FeatureDiscoveryService } from 'src/domains/analytics/services/feature-discovery.service';

/**
 * Which features the store has used, for Home's "Do more with
 * SalesCenta" cards. Open to every role, like the home summary: the
 * answers are yes/no facts about the store, and the admin decides which
 * cards each person sees from their own permissions.
 *
 * GET /api/dashboard/feature-discovery?storeId=...
 */
@Controller('dashboard/feature-discovery')
@UseGuards(JwtAuthGuard)
export class FeatureDiscoveryController extends BaseController {
  constructor(private readonly discovery: FeatureDiscoveryService) {
    super();
  }

  @Get()
  async get(@CurrentUser() user: User, @Query('storeId') storeId: string) {
    if (!storeId) throw new BadRequestException('storeId is required');
    return this.discovery.forStore(user.companyId, storeId);
  }
}
