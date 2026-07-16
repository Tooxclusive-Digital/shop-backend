import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Put,
  Query,
  SetMetadata,
  UseGuards,
} from '@nestjs/common';
import { BaseController } from 'src/infrastructure/interceptor/base.controller';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { CurrentUser } from '../common/decorator/current-user.decorator';
import { User } from 'src/channels/admin/common/types/user.type';
import { EmailSenderConfigService } from 'src/domains/campaigns/services/email-sender-config.service';
import { UpsertEmailSenderConfigDto } from './dto/email-sender-config.dto';

@Controller('email-config')
@UseGuards(JwtAuthGuard)
export class EmailSenderConfigController extends BaseController {
  constructor(private readonly emailConfig: EmailSenderConfigService) {
    super();
  }

  @Get()
  @SetMetadata('permissions', ['campaigns.read'])
  getConfig(@CurrentUser() user: User, @Query('storeId') storeId?: string) {
    if (!storeId) throw new BadRequestException('storeId is required');
    return this.emailConfig.getConfig(user.companyId, storeId);
  }

  @Put()
  @SetMetadata('permissions', ['campaigns.manage'])
  upsertConfig(
    @CurrentUser() user: User,
    @Query('storeId') storeId: string | undefined,
    @Body() body: UpsertEmailSenderConfigDto,
  ) {
    if (!storeId) throw new BadRequestException('storeId is required');
    return this.emailConfig.upsertConfig(user.companyId, storeId, body);
  }
}
