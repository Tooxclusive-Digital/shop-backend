import { IsEmail } from 'class-validator';

export class ApprovePayoutDto {
  /** The support-app user approving it, recorded on the payout. */
  @IsEmail()
  approvedBy!: string;
}
