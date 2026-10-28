import { IsIn, IsUUID } from 'class-validator';
import { adminRoleEnum } from 'src/infrastructure/drizzle/schema';
import type { AdminRole } from 'src/domains/platform/services/platform-auth.service';

export class SetAdminRoleDto {
  @IsIn(adminRoleEnum.enumValues)
  role!: AdminRole;

  /** The support-app user making the change; must be an owner. */
  @IsUUID()
  actorId!: string;
}
