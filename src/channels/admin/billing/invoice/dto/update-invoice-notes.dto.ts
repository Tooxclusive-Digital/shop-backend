import { IsOptional, IsString, MaxLength } from 'class-validator';
import { INVOICE_NOTES_MAX } from 'src/domains/billing/invoice/invoice-notes';

export class UpdateInvoiceNotesDto {
  /** Printed under Notes on the PDF; empty or null takes it off. */
  @IsOptional()
  @IsString()
  @MaxLength(INVOICE_NOTES_MAX)
  notes?: string | null;
}
