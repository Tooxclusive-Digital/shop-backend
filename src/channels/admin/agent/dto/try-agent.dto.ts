import {
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
} from 'class-validator';

export class TryAgentDto {
  @IsUUID()
  storeId!: string;

  /** Made by the admin when a Try chat starts. */
  @IsUUID()
  conversationId!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(2000)
  message!: string;

  /** The customer to play. Absent or null plays a guest. */
  @IsOptional()
  @IsUUID()
  customerId?: string | null;
}

export class RateAgentReplyDto {
  @IsUUID()
  storeId!: string;

  @IsUUID()
  logId!: string;

  @IsIn(['good', 'bad'])
  rating!: 'good' | 'bad';
}
