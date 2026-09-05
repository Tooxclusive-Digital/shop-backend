import { IsString, IsUUID, MaxLength, MinLength } from 'class-validator';

export class RequestSupportAccessDto {
  /**
   * The specific owner support picked from the search. Not a companyId:
   * a company can have several owners, and choosing for them means the
   * consent request goes to whoever a heuristic lands on rather than
   * whoever support actually meant to contact.
   */
  @IsUUID()
  merchantUserId: string;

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

export class IssueImpersonationTokenDto {
  /**
   * Who is asking to act. Checked against the grant's requester — a
   * colleague's approval is not transferable, and the audit trail has to
   * name whoever actually made each change.
   */
  @IsUUID()
  actingAdminUserId: string;
}

export class RedeemHandoffDto {
  /** The one-time code from createHandoffCode. Base64url, not a UUID. */
  @IsString()
  @MinLength(20)
  @MaxLength(64)
  code: string;
}
