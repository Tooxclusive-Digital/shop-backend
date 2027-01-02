import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayNotEmpty,
  IsArray,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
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

  /** Where the customer would be writing from; the website if absent. */
  @IsOptional()
  @IsIn(['web', 'instagram'])
  channel?: 'web' | 'instagram';
}

export class RateAgentReplyDto {
  @IsUUID()
  storeId!: string;

  @IsUUID()
  logId!: string;

  @IsIn(['good', 'bad'])
  rating!: 'good' | 'bad';
}

export class AgentOverviewQueryDto {
  @IsUUID()
  storeId!: string;

  /** How far back, in days. Default 30. */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(365)
  days?: number;
}

/** Questions it couldn't answer, taken off Train's list without an answer. */
export class SkipAgentQuestionDto {
  @IsUUID()
  storeId!: string;

  /** Every turn the question stands for. */
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(500)
  @IsUUID('all', { each: true })
  logIds!: string[];
}

/** The merchant's answer to a question it couldn't answer. */
export class TeachAgentDto extends SkipAgentQuestionDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  question!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(2000)
  answer!: string;
}
