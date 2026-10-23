import { Controller, Get, Query, SetMetadata, UseGuards } from '@nestjs/common';
import { AuditService } from '../../../domains/audit/audit.service';
import { User } from 'src/domains/iam/types/user.type';
import { BaseController } from 'src/infrastructure/interceptor/base.controller';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { CurrentUser } from '../common/decorator/current-user.decorator';

@Controller('audit')
@UseGuards(JwtAuthGuard)
export class AuditController extends BaseController {
  constructor(private readonly auditService: AuditService) {
    super();
  }

  @Get('logs')
  @SetMetadata('permissions', ['audit.logs.read'])
  async getAuditLogs(
    @CurrentUser() user: User,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
    @Query('entity') entity?: string,
  ) {
    return this.auditService.getAuditLogs(user.companyId, {
      limit: limit ? Number(limit) : undefined,
      offset: offset ? Number(offset) : undefined,
      entity,
    });
  }

  /**
   * The admin table's source: one page of the log plus the matching total,
   * so it can page through a company's whole history. A separate route
   * because `logs` returns a bare array, which clients already read.
   */
  @Get('logs/page')
  @SetMetadata('permissions', ['audit.logs.read'])
  async searchAuditLogs(
    @CurrentUser() user: User,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
    @Query('entity') entity?: string,
    @Query('search') search?: string,
  ) {
    return this.auditService.searchAuditLogs(user.companyId, {
      limit: limit ? Number(limit) || undefined : undefined,
      offset: offset ? Number(offset) || undefined : undefined,
      entity: entity || undefined,
      search: search || undefined,
    });
  }

  @Get('authentication-logs')
  @SetMetadata('permissions', ['audit.auth.read'])
  async getAuthenticationLogs(@CurrentUser() user: User) {
    return this.auditService.getLoginAudit(user.companyId);
  }
}
