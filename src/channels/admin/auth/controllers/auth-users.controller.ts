import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  SetMetadata,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';

import { InviteUserDto } from '../dto/invite-user.dto';
import { EditUserRoleDto } from '../dto/edit-user-role.dto';

import { User } from 'src/channels/admin/common/types/user.type';
import { UserService } from 'src/domains/auth/services';
import { InvitationsService } from 'src/domains/auth/services/invitations.service';
import { UserStoreAccessService } from 'src/domains/auth/services/user-store-access.service';
import { ResponseInterceptor } from 'src/infrastructure/interceptor/error-interceptor';
import { AuditInterceptor } from 'src/channels/admin/audit/audit.interceptor';
import { Audit } from 'src/channels/admin/audit/audit.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { CurrentUser } from '../../common/decorator/current-user.decorator';
import { SyncUserStoresDto } from '../dto/sync-user-stores.dto';

@UseInterceptors(AuditInterceptor)
@Controller('auth')
export class AuthUsersController {
  constructor(
    private readonly user: UserService,
    private readonly invitations: InvitationsService,
    private readonly userStoreAccess: UserStoreAccessService, // 👈
  ) {}

  // ThrottlerGuard must be applied explicitly here — ThrottlerModule.forRoot
  // alone does not enforce @Throttle.
  @HttpCode(HttpStatus.CREATED)
  @UseInterceptors(ResponseInterceptor)
  @Post('invite')
  @UseGuards(JwtAuthGuard, ThrottlerGuard)
  @Throttle({ default: { limit: 5, ttl: 600_000 } })
  @SetMetadata('roles', ['owner'])
  @Audit({ action: 'New User Invite', entity: 'User' })
  async invite(@Body() dto: InviteUserDto, @CurrentUser() user: User) {
    return this.invitations.inviteUser(dto, user);
  }

  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 5, ttl: 600_000 } })
  @HttpCode(HttpStatus.CREATED)
  @UseInterceptors(ResponseInterceptor)
  @Post('invite-user')
  async acceptInvite(@Body('token') token: string) {
    return this.invitations.verifyInvite(token);
  }

  @HttpCode(HttpStatus.OK)
  @UseInterceptors(ResponseInterceptor)
  @UseGuards(JwtAuthGuard)
  @SetMetadata('roles', ['owner'])
  @Audit({ action: 'Updated User Role', entity: 'User' })
  @Patch('edit-user-role/:id')
  async editUserRole(@Body() dto: EditUserRoleDto, @Param('id') id: string) {
    return this.user.editUserRole(id, dto);
  }

  @Get('company-users')
  @UseInterceptors(ResponseInterceptor)
  @UseGuards(JwtAuthGuard)
  async getCompanyUsers(@CurrentUser() user: User) {
    return this.user.companyUsers(user.companyId);
  }

  @HttpCode(HttpStatus.OK)
  @UseInterceptors(ResponseInterceptor)
  @UseGuards(JwtAuthGuard)
  @SetMetadata('roles', ['owner'])
  @Audit({ action: 'Removed User', entity: 'User' })
  @Patch(':id/remove')
  async removeUser(@Param('id') id: string, @CurrentUser() user: User) {
    await this.user.setUserActive(id, false, user.id);
    return { removed: true };
  }

  @HttpCode(HttpStatus.OK)
  @UseInterceptors(ResponseInterceptor)
  @UseGuards(JwtAuthGuard)
  @SetMetadata('roles', ['owner'])
  @Audit({ action: 'Restored User', entity: 'User' })
  @Patch(':id/restore')
  async restoreUser(@Param('id') id: string, @CurrentUser() user: User) {
    await this.user.setUserActive(id, true, user.id);
    return { restored: true };
  }

  @HttpCode(HttpStatus.OK)
  @UseInterceptors(ResponseInterceptor)
  @UseGuards(JwtAuthGuard)
  @SetMetadata('roles', ['owner'])
  @Audit({ action: 'Updated User Store Access', entity: 'User' })
  @Patch(':userId/stores')
  async syncUserStores(
    @CurrentUser() user: User,
    @Param('userId') userId: string,
    @Body() dto: SyncUserStoresDto,
  ) {
    return this.userStoreAccess.syncAccess(userId, dto.storeIds, user.id);
  }
}
