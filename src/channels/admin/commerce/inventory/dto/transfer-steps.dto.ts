import {
  IsArray,
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';

/** The bodies of a transfer's steps (docs/transfers/plan.md). */

class RequestLine {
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

export class RequestTransferDto {
  /** Where the stock would come from. */
  @IsUUID()
  fromLocationId: string;

  /** The Sales Lead's own shop. */
  @IsUUID()
  toLocationId: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  notes?: string;

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => RequestLine)
  items: RequestLine[];
}

class DispatchLine {
  @IsUUID()
  productVariantId: string;

  @IsInt()
  @Min(0)
  quantity: number;
}

export class DispatchTransferDto {
  /** What actually left; left out, every line as planned. */
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => DispatchLine)
  items?: DispatchLine[];

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  notes?: string;

  /** Owner or manager at both ends: receive in full in the same go. */
  @IsOptional()
  @IsBoolean()
  receiveNow?: boolean;
}

class ReceiveLine {
  @IsUUID()
  productVariantId: string;

  @IsInt()
  @Min(0)
  received: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  damaged?: number;
}

export class ReceiveTransferDto {
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ReceiveLine)
  items: ReceiveLine[];

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  notes?: string;
}

class ResolveLine {
  @IsUUID()
  productVariantId: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  writeOff?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  returnToOrigin?: number;
}

export class ResolveTransferDto {
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ResolveLine)
  items: ResolveLine[];

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  notes?: string;
}

export class TransferReasonDto {
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  reason?: string;
}

/** Store to store: the lines to match against the destination store. */
export class MatchTransferLinesDto {
  @IsUUID()
  fromLocationId: string;

  @IsUUID()
  toLocationId: string;

  @IsArray()
  @IsUUID('all', { each: true })
  variantIds: string[];
}
