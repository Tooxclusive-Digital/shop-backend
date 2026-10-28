import {
  Body,
  Controller,
  Get,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Patch,
  UseGuards,
} from '@nestjs/common';
import { BaseController } from 'src/infrastructure/interceptor/base.controller';
import { PlatformAdminsService } from 'src/domains/platform/services/platform-admins.service';
import { PlatformAdminGuard } from './platform-admin.guard';
import { SetAdminRoleDto } from './dto/set-admin-role.dto';

/**
 * The support app's team and their roles. Platform-only, behind the shared
 * internal key.
 */
@Controller('platform/admins')
@UseGuards(PlatformAdminGuard)
export class PlatformAdminsController extends BaseController {
  constructor(private readonly admins: PlatformAdminsService) {
    super();
  }

  @Get()
  list() {
    return this.admins.list();
  }

  /** Read on every support-app request, so a role change applies at once. */
  @Get(':id')
  async get(@Param('id', ParseUUIDPipe) id: string) {
    const admin = await this.admins.get(id);
    if (!admin) throw new NotFoundException('Admin not found');
    return admin;
  }

  @Patch(':id/role')
  setRole(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SetAdminRoleDto,
  ) {
    return this.admins.setRole(dto.actorId, id, dto.role);
  }
}
