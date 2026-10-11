import { IsEmail, IsOptional, IsUUID } from 'class-validator';

/** A team member, or an address that isn't a SalesCenta login. */
export class AddStoreRecipientDto {
  @IsOptional()
  @IsUUID()
  userId?: string;

  @IsOptional()
  @IsEmail()
  email?: string;
}
