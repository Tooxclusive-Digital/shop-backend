import {
  IsArray,
  IsOptional,
  IsString,
  IsUUID,
  ValidateNested,
  IsInt,
  Min,
} from 'class-validator';
import { Type } from 'class-transformer';

class TransferItemInput {
  @IsUUID()
  productVariantId: string;

  @IsInt()
  @Min(1)
  quantity: number;

  /** Store to store: the destination store's variant for this line.
   *  Left out, it's matched (a saved link, barcode, name and options),
   *  or created as a Draft copy when the transfer is dispatched. */
  @IsOptional()
  @IsUUID()
  toVariantId?: string;
}

export class CreateTransferDto {
  @IsUUID()
  fromLocationId: string;

  @IsUUID()
  toLocationId: string;

  @IsOptional()
  @IsString()
  reference?: string;

  @IsOptional()
  @IsString()
  notes?: string;

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => TransferItemInput)
  items: TransferItemInput[];
}
