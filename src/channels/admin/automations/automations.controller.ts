import {
  Body,
  Controller,
  Get,
  Injectable,
  Ip,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Patch,
  PipeTransform,
  Post,
  Query,
  SetMetadata,
  UseGuards,
} from '@nestjs/common';
import { BaseController } from 'src/infrastructure/interceptor/base.controller';
import { User } from 'src/domains/iam/types/user.type';
import {
  isRuleKey,
  type RuleKey,
} from 'src/domains/automations/automation-rules';
import { AUTOMATION_ROLES } from 'src/domains/automations/automation-access';
import { AutomationsService } from 'src/domains/automations/automations.service';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { CurrentUser } from '../common/decorator/current-user.decorator';
import {
  ActDto,
  BoardQueryDto,
  OpenQueryDto,
  SettingDto,
  ShareOutDto,
  StoreDto,
  UndoShareOutDto,
  UndoSkipDto,
} from './dto/automations.dto';

@Injectable()
export class RulePipe implements PipeTransform<string, RuleKey> {
  transform(value: string): RuleKey {
    if (!isRuleKey(value)) throw new NotFoundException('No such automation');
    return value;
  }
}

/**
 * Owners and managers only. Which automations they see also depends on
 * the store and what's turned on, which AutomationsService works out.
 */
@Controller('automations')
@UseGuards(JwtAuthGuard)
@SetMetadata('roles', AUTOMATION_ROLES)
export class AutomationsController extends BaseController {
  constructor(private readonly automations: AutomationsService) {
    super();
  }

  @Get()
  board(@CurrentUser() user: User, @Query() query: BoardQueryDto) {
    return this.automations.board(user, query.storeId, query.person);
  }

  /** For the sidebar's count. */
  @Get('waiting')
  waiting(@CurrentUser() user: User, @Query() query: StoreDto) {
    return this.automations.waiting(user, query.storeId);
  }

  @Get('history')
  history(@CurrentUser() user: User, @Query() query: StoreDto) {
    return this.automations.history(user, query.storeId);
  }

  @Post('undo-skip')
  undoSkip(@CurrentUser() user: User, @Body() dto: UndoSkipDto) {
    return this.automations.undoSkip(user, dto.storeId, dto.ids);
  }

  @Post('share-out/undo')
  undoShareOut(
    @CurrentUser() user: User,
    @Body() dto: UndoShareOutDto,
    @Ip() ip: string,
  ) {
    return this.automations.undoShareOut(user, dto, ip);
  }

  @Get(':rule/items')
  items(
    @CurrentUser() user: User,
    @Param('rule', RulePipe) rule: RuleKey,
    @Query() query: BoardQueryDto,
  ) {
    return this.automations.items(user, query.storeId, rule, query.person);
  }

  @Get(':rule/items/:id')
  open(
    @CurrentUser() user: User,
    @Param('rule', RulePipe) rule: RuleKey,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: OpenQueryDto,
  ) {
    return this.automations.open(user, query.storeId, rule, id, query.channel);
  }

  @Post(':rule/act')
  act(
    @CurrentUser() user: User,
    @Param('rule', RulePipe) rule: RuleKey,
    @Body() dto: ActDto,
    @Ip() ip: string,
  ) {
    return this.automations.act(user, rule, dto, ip);
  }

  @Post(':rule/share-out')
  shareOut(
    @CurrentUser() user: User,
    @Param('rule', RulePipe) rule: RuleKey,
    @Body() dto: ShareOutDto,
    @Ip() ip: string,
  ) {
    return this.automations.shareOut(user, rule, dto, ip);
  }

  /** What a setting would do the moment it's saved. */
  @Post(':rule/preview')
  preview(
    @CurrentUser() user: User,
    @Param('rule', RulePipe) rule: RuleKey,
    @Body() dto: SettingDto,
  ) {
    return this.automations.preview(user, dto.storeId, rule, dto);
  }

  @Patch(':rule')
  save(
    @CurrentUser() user: User,
    @Param('rule', RulePipe) rule: RuleKey,
    @Body() dto: SettingDto,
  ) {
    return this.automations.save(user, dto.storeId, rule, {
      mode: dto.mode,
      config: dto.config,
    });
  }
}
