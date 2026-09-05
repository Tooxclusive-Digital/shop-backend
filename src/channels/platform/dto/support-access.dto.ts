import { IsString, IsUUID, MaxLength, MinLength } from 'class-validator';

export class RequestSupportAccessDto {
  @IsUUID()
  companyId: string;

  @IsUUID()
  requestedByAdminUserId: string;

  /**
   * Shown to the merchant verbatim in the consent email, so they approve
   * a specific job. Minimum length is deliberate — "help" tells them
   * nothing and makes the consent meaningless.
   */
  @IsString()
  @MinLength(10)
  @MaxLength(300)
  reason: string;
}
