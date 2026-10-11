// dto/create-return.dto.ts
import {
  IsArray,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Min,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';

export class RequestReturnLineItemDto {
  @IsUUID()
  orderItemId!: string;

  @IsInt()
  @Min(1)
  quantity!: number;

  /** Overrides the return's top-level reason for this line. */
  @IsOptional()
  @IsString()
  reason?: string;
}

export class CreateReturnDto {
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => RequestReturnLineItemDto)
  items!: RequestReturnLineItemDto[];

  /** Optional if every line in `items` has its own `reason`. */
  @IsOptional()
  @IsString()
  reason?: string;

  @IsOptional()
  @IsString()
  note?: string;
}
