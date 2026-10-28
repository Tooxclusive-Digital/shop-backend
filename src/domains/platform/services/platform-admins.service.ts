import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { asc, eq } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import { adminUsers } from 'src/infrastructure/drizzle/schema';
import type { AdminRole } from './platform-auth.service';

export type PlatformAdmin = {
  id: string;
  email: string;
  name: string;
  role: AdminRole;
  createdAt: Date;
};

const columns = {
  id: adminUsers.id,
  email: adminUsers.email,
  name: adminUsers.name,
  role: adminUsers.role,
  createdAt: adminUsers.createdAt,
};

/**
 * The support app's own team: who they are and what each can reach.
 *
 * The support app reads an admin's role from here on every request rather
 * than trusting the one in its session cookie, so a role change applies
 * straight away instead of when the 30-day session runs out.
 */
@Injectable()
export class PlatformAdminsService {
  private readonly logger = new Logger(PlatformAdminsService.name);

  constructor(@Inject(DRIZZLE) private readonly db: db) {}

  async get(id: string): Promise<PlatformAdmin | null> {
    const [admin] = await this.db
      .select(columns)
      .from(adminUsers)
      .where(eq(adminUsers.id, id))
      .execute();
    return admin ?? null;
  }

  async list(): Promise<PlatformAdmin[]> {
    return this.db
      .select(columns)
      .from(adminUsers)
      .orderBy(asc(adminUsers.name))
      .execute();
  }

  /**
   * Only an owner may change a role, and the last owner can't be demoted:
   * with no owner left, nobody could reach the Team page to undo it short
   * of SQL. Owner rows are locked for the check so two owners demoting each
   * other at once can't both pass it.
   */
  async setRole(
    actorId: string,
    targetId: string,
    role: AdminRole,
  ): Promise<PlatformAdmin> {
    return this.db.transaction(async (tx) => {
      const owners = await tx
        .select({ id: adminUsers.id })
        .from(adminUsers)
        .where(eq(adminUsers.role, 'owner'))
        .for('update')
        .execute();

      if (!owners.some((o) => o.id === actorId)) {
        throw new ForbiddenException('Only an owner can change roles');
      }

      const [target] = await tx
        .select(columns)
        .from(adminUsers)
        .where(eq(adminUsers.id, targetId))
        .execute();
      if (!target) throw new NotFoundException('Admin not found');
      if (target.role === role) return target;

      if (target.role === 'owner' && owners.length === 1) {
        throw new BadRequestException(
          'Make someone else an owner before changing the last owner',
        );
      }

      const [updated] = await tx
        .update(adminUsers)
        .set({ role, updatedAt: new Date() })
        .where(eq(adminUsers.id, targetId))
        .returning(columns)
        .execute();

      this.logger.log(
        `Admin ${target.email}: ${target.role} -> ${role} (by ${actorId})`,
      );
      return updated;
    });
  }
}
