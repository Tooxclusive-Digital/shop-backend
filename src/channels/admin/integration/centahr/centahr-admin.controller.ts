import {
  Body,
  Controller,
  Delete,
  Get,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { IsBoolean, IsString, MaxLength } from 'class-validator';
import type { User } from 'src/domains/iam/types/user.type';
import { BaseController } from 'src/infrastructure/interceptor/base.controller';
import { CentahrConnectService } from 'src/domains/integration/centahr/centahr-connect.service';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { CurrentUser } from '../../common/decorator/current-user.decorator';

class ConsentQueryDto {
  @IsString()
  @MaxLength(100)
  client_id!: string;

  @IsString()
  @MaxLength(2000)
  redirect_uri!: string;
}

class ConsentDecisionDto extends ConsentQueryDto {
  @IsString()
  @MaxLength(4000)
  state!: string;

  @IsBoolean()
  allow!: boolean;
}

/**
 * The admin's half of connecting CentaHR: the /connect/centahr approval
 * page (who's asking, and Allow or Deny), and the "Connected to CentaHR"
 * card in Settings → Integrations. Only an owner approves or disconnects;
 * anyone signed in sees the status and is told to ask an owner.
 */
@Controller('integrations/centahr')
@UseGuards(JwtAuthGuard)
export class CentahrAdminController extends BaseController {
  constructor(private readonly connect: CentahrConnectService) {
    super();
  }

  @Get('consent')
  consent(@CurrentUser() user: User, @Query() q: ConsentQueryDto) {
    return this.connect.consentInfo(user, q.client_id, q.redirect_uri);
  }

  @Post('consent')
  decide(@CurrentUser() user: User, @Body() dto: ConsentDecisionDto) {
    return this.connect.decide(user, {
      clientId: dto.client_id,
      redirectUri: dto.redirect_uri,
      state: dto.state,
      allow: dto.allow,
    });
  }

  @Get('settings')
  async settings(@CurrentUser() user: User) {
    return {
      connection: await this.connect.status(user.companyId),
      canManage: user.role === 'owner' && !user.impersonatedBy,
    };
  }

  @Delete('settings')
  disconnect(@CurrentUser() user: User) {
    return this.connect.revokeForCompany(user);
  }
}
