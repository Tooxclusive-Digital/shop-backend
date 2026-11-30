// src/modules/auth/user.service.ts
import { Injectable, Inject, BadRequestException } from '@nestjs/common';
import { and, eq, sql } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import {
  users,
  companyRoles,
  deviceTokens,
} from 'src/infrastructure/drizzle/schema';
import { AwsService } from 'src/infrastructure/aws/aws.service';
import { CacheService } from 'src/infrastructure/cache/cache.service';
import { UpdateProfileInput } from '../inputs';
import { EditUserRoleInput } from '../inputs/edit-user-role.type';

@Injectable()
export class UserService {
  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly awsService: AwsService,
    private readonly cacheService: CacheService,
  ) {}

  async findUserByEmail(email: string) {
    const [user] = await this.db
      .select()
      .from(users)
      .where(eq(users.email, email.toLowerCase()))
      .limit(1)
      .execute();

    return user;
  }

  async findUserById(userId: string) {
    const [user] = await this.db
      .select()
      .from(users)
      .where(eq(users.id, userId))
      .limit(1)
      .execute();

    return user;
  }

  async getUserProfile(userId: string) {
    const [user] = await this.db
      .select({
        id: users.id,
        email: users.email,
        role: companyRoles.name,
        first_name: users.firstName,
        last_name: users.lastName,
        avatar: users.avatar,
      })
      .from(users)
      .innerJoin(companyRoles, eq(users.companyRoleId, companyRoles.id))
      .where(eq(users.id, userId))
      .execute();

    if (!user) {
      throw new BadRequestException('User not found.');
    }

    return user;
  }

  async updateUserProfile(userId: string, dto: UpdateProfileInput) {
    let avatarUrl: string | undefined;

    if (dto.avatar) {
      avatarUrl = await this.awsService.uploadImageToS3(
        dto.email ?? userId,
        'avatar',
        dto.avatar,
      );
    }

    const [userRow] = await this.db
      .update(users)
      .set({
        firstName: dto.first_name || undefined,
        lastName: dto.last_name || undefined,
        ...(avatarUrl ? { avatar: avatarUrl } : {}),
      })
      .where(eq(users.id, userId))
      .returning({
        id: users.id,
        email: users.email,
        firstName: users.firstName,
        lastName: users.lastName,
        avatar: users.avatar,
        companyId: users.companyId,
      })
      .execute();

    if (!userRow) {
      throw new BadRequestException('User not found or update failed.');
    }

    await this.cacheService.bumpCompanyVersion(userRow.companyId);

    return userRow;
  }

  // Optional: admin-ish, but still “user related”.
  async companyUsers(companyId: string) {
    const allUsers = await this.db
      .select({
        id: users.id,
        email: users.email,
        role: companyRoles.name,
        firstName: users.firstName,
        lastName: users.lastName,
        avatar: users.avatar,
        lastLogin: users.lastLogin,
        isActive: users.isActive,
      })
      .from(users)
      .innerJoin(companyRoles, eq(users.companyRoleId, companyRoles.id))
      .where(eq(users.companyId, companyId))
      .execute();

    if (allUsers.length === 0) {
      throw new BadRequestException('No users found for this company.');
    }

    return allUsers;
  }

  async editUserRole(userId: string, dto: EditUserRoleInput) {
    const [existing] = await this.db
      .select({ companyId: users.companyId })
      .from(users)
      .where(eq(users.id, userId))
      .execute();

    if (!existing) throw new BadRequestException('User not found');

    await this.db
      .update(users)
      // Set by hand in SalesCenta: CentaHR asks before changing it.
      .set({ companyRoleId: dto.companyRoleId, roleSetByHandAt: new Date() })
      .where(eq(users.id, userId))
      .execute();

    // Permissions attached to this user are cached separately from the
    // versioned company-wide caches (see getPermissionsForUser) — without
    // this, the user would keep acting under their old role's permissions
    // until that cache entry happens to expire on its own.
    await this.cacheService.del(
      `user_permissions:${existing.companyId}:${userId}`,
    );
    await this.cacheService.bumpCompanyVersion(existing.companyId);
  }

  async setUserActive(userId: string, isActive: boolean, actingUserId: string) {
    const [existing] = await this.db
      .select({
        companyId: users.companyId,
        role: companyRoles.name,
        isActive: users.isActive,
      })
      .from(users)
      .innerJoin(companyRoles, eq(users.companyRoleId, companyRoles.id))
      .where(eq(users.id, userId))
      .execute();

    if (!existing) throw new BadRequestException('User not found');

    if (userId === actingUserId) {
      throw new BadRequestException('You cannot remove your own account.');
    }

    if (!isActive && existing.isActive && existing.role === 'owner') {
      const [{ count }] = await this.db
        .select({ count: sql<number>`count(*)::int` })
        .from(users)
        .innerJoin(companyRoles, eq(users.companyRoleId, companyRoles.id))
        .where(
          and(
            eq(users.companyId, existing.companyId),
            eq(companyRoles.name, 'owner'),
            eq(users.isActive, true),
          ),
        )
        .execute();

      if (count <= 1) {
        throw new BadRequestException(
          'A company must have at least one active owner.',
        );
      }
    }

    await this.db
      .update(users)
      .set({ isActive })
      .where(eq(users.id, userId))
      .execute();

    // A removed user's existing JWT is rejected on the next request via
    // JwtStrategy re-reading isActive from the DB, but their cached
    // permissions/role would otherwise linger until natural expiry.
    await this.cacheService.del(
      `user_permissions:${existing.companyId}:${userId}`,
    );
    await this.cacheService.bumpCompanyVersion(existing.companyId);

    // PushSenderService already excludes inactive users at query time, so
    // this isn't required for correctness — just stops a removed user's
    // dead device tokens from lingering in the table indefinitely.
    if (!isActive) {
      await this.db
        .delete(deviceTokens)
        .where(eq(deviceTokens.userId, userId))
        .execute();
    }
  }
}
