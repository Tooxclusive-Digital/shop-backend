import {
  Body,
  Controller,
  Get,
  HttpCode,
  Post,
  Put,
  Query,
  SetMetadata,
  UseGuards,
} from '@nestjs/common';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { BaseController } from 'src/infrastructure/interceptor/base.controller';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { CurrentUser } from '../common/decorator/current-user.decorator';
import { User } from 'src/domains/iam/types/user.type';
import { AgentSettingsService } from 'src/domains/agent/services/agent-settings.service';
import { HistoryQueryDto } from '../assistant/dto/history-query.dto';
import { SaveAgentSettingsDto } from './dto/save-agent-settings.dto';
import { AgentTryService } from 'src/domains/agent/services/agent-try.service';
import {
  AgentOverviewQueryDto,
  RateAgentReplyDto,
  SkipAgentQuestionDto,
  TeachAgentDto,
  TryAgentDto,
} from './dto/try-agent.dto';
import { AgentOverviewService } from 'src/domains/agent/services/agent-overview.service';
import { AgentTeachService } from 'src/domains/agent/services/agent-teach.service';

// The sales agent's setup, for owners and managers: the roles that hold
// stores.update.
@Controller('admin/agent')
@UseGuards(JwtAuthGuard)
export class AgentController extends BaseController {
  constructor(
    private readonly settings: AgentSettingsService,
    private readonly tryChat: AgentTryService,
    private readonly overviewService: AgentOverviewService,
    private readonly teachService: AgentTeachService,
  ) {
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

  /** What the agent has done: its Overview page. */
  @Get('overview')
  @SetMetadata('permissions', ['stores.update'])
  overview(@CurrentUser() user: User, @Query() query: AgentOverviewQueryDto) {
    return this.overviewService.overview(
      user.companyId,
      query.storeId,
      query.days ?? 30,
    );
  }

  /** What the agent can answer from, with the gaps: its Train page. */
  @Get('knows')
  @SetMetadata('permissions', ['stores.update'])
  knows(@CurrentUser() user: User, @Query() query: HistoryQueryDto) {
    return this.overviewService.knows(user.companyId, query.storeId);
  }

  /** Questions it couldn't answer, and replies rated bad: Train's list. */
  @Get('questions')
  @SetMetadata('permissions', ['stores.update'])
  questions(@CurrentUser() user: User, @Query() query: HistoryQueryDto) {
    return this.teachService.questions(user.companyId, query.storeId);
  }

  /** Answers a question: the answer goes into what it should know. */
  @Post('questions/teach')
  @HttpCode(200)
  @SetMetadata('permissions', ['stores.update'])
  teach(@CurrentUser() user: User, @Body() dto: TeachAgentDto) {
    const { storeId, ...input } = dto;
    return this.teachService.teach(user.companyId, storeId, user.id, input);
  }

  /** Takes a question off the list without an answer. */
  @Post('questions/skip')
  @HttpCode(200)
  @SetMetadata('permissions', ['stores.update'])
  skip(@CurrentUser() user: User, @Body() dto: SkipAgentQuestionDto) {
    return this.teachService.skip(
      user.companyId,
      dto.storeId,
      user.id,
      dto.logIds,
    );
  }

  /** One message in "Try [name]", played as a guest or a customer. Free. */
  @Post('try')
  @HttpCode(200)
  @SetMetadata('permissions', ['stores.update'])
  // ThrottlerGuard must be applied explicitly: it isn't a global guard.
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  try(@CurrentUser() user: User, @Body() dto: TryAgentDto) {
    const { storeId, ...input } = dto;
    return this.tryChat.turn(user.companyId, storeId, user.id, input);
  }

  /** Thumbs up or down on a Try reply; the ratings feed training. */
  @Post('try/rate')
  @HttpCode(200)
  @SetMetadata('permissions', ['stores.update'])
  rate(@CurrentUser() user: User, @Body() dto: RateAgentReplyDto) {
    return this.tryChat.rate(
      user.companyId,
      dto.storeId,
      user.id,
      dto.logId,
      dto.rating,
    );
  }
}
