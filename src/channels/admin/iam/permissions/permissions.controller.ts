import {
  Controller,
  Get,
  Post,
  Param,
  UseGuards,
  Body,
  Patch,
  SetMetadata,
  Ip,
} from '@nestjs/common';
import { User } from 'src/channels/admin/common/types/user.type';
import { CreatePermissionDto } from './dto/create-permission.dto';
import { UpdateCompanyPermissionsDto } from './dto/update-company-permission.dto';
import { BaseController } from 'src/infrastructure/interceptor/base.controller';
import { CompanyRoleName } from 'src/infrastructure/drizzle/schema/enum.schema';
import { PermissionsService } from 'src/domains/iam/permissions/permissions.service';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { CurrentUser } from '../../common/decorator/current-user.decorator';

@Controller('permissions')
export class PermissionsController extends BaseController {
  constructor(private readonly permissionsService: PermissionsService) {
    super();
  }

  // ⚠️ Disabled — uncomment + redeploy only when you actually need to run a
  // seed/backfill or full resync, then re-comment and redeploy again
  // afterward. Don't leave these live.
  //
  // @Post('seed')
  // @UseGuards(JwtAuthGuard)
  // @SetMetadata('permissions', ['permissions.manage'])
  // seedPermissions() {
  //   return this.permissionsService.create();
  // }

  // @Post('seed-new-roles')
  // seedNewSystemRolesForAllCompanies() {
  //   return this.permissionsService.seedNewSystemRolesForAllCompanies();
  // }

  // @Post('sync')
  // @UseGuards(JwtAuthGuard)
  // @SetMetadata('permissions', ['permissions.manage'])
  // syncAllCompanyPermissions() {
  //   return this.permissionsService.syncAllCompanyPermissions();
  // }

  /**
   * The signed-in user's own permissions, including plan and trial tags.
   *
   * Exists so the session cookie does not have to carry them. An owner
   * holds 716 permissions — about 16KB of JSON, ~22KB once signed — which
   * next-auth splits across six cookie chunks sent on every request, and
   * that overflows the 8KB header limit Fastify and most proxies impose.
   *
   * Deliberately ungated: every authenticated user may read their own
   * permission list, and gating it on 'permissions.read' would make the
   * UI unable to discover what the user can do.
   */
  @Get('me')
  @UseGuards(JwtAuthGuard)
  async myPermissions(@CurrentUser() user: User) {
    return this.permissionsService.getEffectivePermissionsForCurrentUser(
      user.id,
    );
  }

  @Get()
  @UseGuards(JwtAuthGuard)
  @SetMetadata('permissions', ['permissions.read'])
  findAllPermissions() {
    return this.permissionsService.findAll();
  }

  // Company Roles
  @Get('company/roles')
  @UseGuards(JwtAuthGuard)
  @SetMetadata('permissions', ['roles.read'])
  findAllCompanyRoles(@CurrentUser() user: User) {
    return this.permissionsService.getRolesByCompany(user.companyId);
  }

  @Post('company/roles')
  @UseGuards(JwtAuthGuard)
  @SetMetadata('permissions', ['roles.manage'])
  createCompanyRole(
    @CurrentUser() user: User,
    @Body()
    body: { displayName: string; baseRoleId?: string; permissionIds: string[] },
  ) {
    return this.permissionsService.createCompanyRole({
      companyId: user.companyId,
      displayName: body.displayName,
      baseRoleId: body.baseRoleId,
      permissionIds: body.permissionIds,
    });
  }

  @Patch('company/roles/:roleId')
  @UseGuards(JwtAuthGuard)
  @SetMetadata('permissions', ['roles.manage'])
  findCompanyRoleById(
    @CurrentUser() user: User,
    @Param('roleId') roleId: string,
    @Body('name') name: CompanyRoleName,
  ) {
    return this.permissionsService.updateRole(user.companyId, roleId, name);
  }

  @Post('assign')
  @UseGuards(JwtAuthGuard)
  @SetMetadata('permissions', ['permissions.manage'])
  assignPermissionToRole(
    @CurrentUser() user: User,
    @Body() dto: CreatePermissionDto,
  ) {
    return this.permissionsService.assignPermissionToRole(
      user.companyId,
      dto.roleId,
      dto.permissionId,
    );
  }

  @Get('company-all')
  @UseGuards(JwtAuthGuard)
  @SetMetadata('permissions', ['permissions.read'])
  findAllUserPermissions(@CurrentUser() user: User) {
    return this.permissionsService.getCompanyPermissionsSummary(user.companyId);
  }

  @Patch()
  @UseGuards(JwtAuthGuard)
  @SetMetadata('permissions', ['permissions.manage'])
  async updatePermissions(
    @CurrentUser() user: User,
    @Body() body: UpdateCompanyPermissionsDto,
    @Ip() ip: string,
  ) {
    const { rolePermissions } = body;
    await this.permissionsService.updateCompanyRolePermissions(
      rolePermissions,
      user,
      ip,
    );
    return { message: 'Permissions updated successfully' };
  }
}
