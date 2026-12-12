import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  Min,
} from 'class-validator';
import {
  ADJUSTMENT_REASON_KEYS,
  type AdjustmentReason,
} from 'src/domains/commerce/inventory/adjustment-reasons';

export class SetInventoryLevelDto {
  @IsUUID()
  productVariantId: string;

  /** Omit for the store's default warehouse — the original behaviour.
   * A stock tally counts one location, so it names the one it counted. */
  @IsOptional()
  @IsUUID()
  locationId?: string;

  @IsInt()
  @Min(0)
  quantity: number;

  @IsInt()
  @Min(0)
  safetyStock: number;
}

export class AdjustInventoryLevelDto {
  @IsUUID()
  productVariantId: string;

  @IsUUID()
  locationId: string;

  @IsInt()
  // can be negative (e.g. -5), so no @Min here
  delta: number;

  /** Why: the admin asks for one. Optional so older app versions, which
   * don't send it, keep working. */
  @IsOptional()
  @IsIn(ADJUSTMENT_REASON_KEYS)
  reason?: AdjustmentReason;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  notes?: string;
}
