import {
  Controller,
  Get,
  Param,
  Post,
  Query,
  SetMetadata,
  UseGuards,
} from '@nestjs/common';
import { BaseController } from 'src/infrastructure/interceptor/base.controller';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { CurrentUser } from '../common/decorator/current-user.decorator';
import { User } from 'src/domains/iam/types/user.type';
import { NudgesService } from 'src/domains/nudges/services/nudges.service';
import { ListNudgesDto } from './dto/list-nudges.dto';

@Controller('admin/nudges')
@UseGuards(JwtAuthGuard)
export class NudgesController extends BaseController {
  constructor(private readonly nudges: NudgesService) {
    super();
  }

  @Get()
  @SetMetadata('permissions', ['analytics.read'])
  list(@CurrentUser() user: User, @Query() query: ListNudgesDto) {
    return this.nudges.listActive(
      user.companyId,
      query.storeId,
      user.permissions,
    );
  }

  @Post(':nudgeId/dismiss')
  @SetMetadata('permissions', ['analytics.read'])
  dismiss(@CurrentUser() user: User, @Param('nudgeId') nudgeId: string) {
    return this.nudges.dismiss(user.companyId, nudgeId, user.permissions);
  }
}
