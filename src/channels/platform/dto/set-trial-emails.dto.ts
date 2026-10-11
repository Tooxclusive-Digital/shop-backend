import { IsBoolean, IsEmail } from 'class-validator';

export class SetTrialEmailsDto {
  /** true silences the automated trial emails for this merchant. */
  @IsBoolean()
  muted!: boolean;

  /** The support-app user making the change, for the log. */
  @IsEmail()
  changedBy!: string;
}
