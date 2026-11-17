import {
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
import { User } from 'src/domains/iam/types/user.type';
import { AgentSettingsService } from 'src/domains/agent/services/agent-settings.service';
import { HistoryQueryDto } from '../assistant/dto/history-query.dto';
import { SaveAgentSettingsDto } from './dto/save-agent-settings.dto';

// The sales agent's setup, for owners and managers: the roles that hold
// stores.update.
@Controller('admin/agent')
@UseGuards(JwtAuthGuard)
export class AgentController extends BaseController {
  constructor(private readonly settings: AgentSettingsService) {
    super();
  }

  /** The store's agent, or null before it has been set up. */
  @Get('settings')
  @SetMetadata('permissions', ['stores.update'])
  get(@CurrentUser() user: User, @Query() query: HistoryQueryDto) {
    return this.settings.get(user.companyId, query.storeId);
  }

  @Put('settings')
  @SetMetadata('permissions', ['stores.update'])
  save(@CurrentUser() user: User, @Body() dto: SaveAgentSettingsDto) {
    const { storeId, ...input } = dto;
    return this.settings.save(user.companyId, storeId, input);
  }
}
