import {
  IsArray,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsPositive,
  IsUUID,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';

class TransferItemDto {
  @IsUUID()
  @IsNotEmpty()
  productVariantId!: string;

  @IsInt()
  @IsPositive()
  quantity!: number;

  /** Store to store: the destination store's variant for this line.
   *  Left out, it's matched (a saved link, barcode, name and options),
   *  or created as a Draft copy when the transfer is dispatched. */
  @IsOptional()
  @IsUUID()
  toVariantId?: string;
}

export class UpdateTransferItemsDto {
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => TransferItemDto)
  items!: TransferItemDto[];
}
