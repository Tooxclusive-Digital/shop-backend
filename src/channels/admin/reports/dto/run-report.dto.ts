import {
  IsDateString,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
} from 'class-validator';
import {
  REPORT_DATE_PRESETS,
  type ReportDatePreset,
} from 'src/domains/reports/report-date-range';

const PRESETS = REPORT_DATE_PRESETS.map((p) => p.value);

export class RunReportDto {
  /** Registry key, e.g. "ar_aging_summary". */
  @IsString()
  reportKey!: string;

  @IsOptional()
  @IsIn(PRESETS)
  preset?: ReportDatePreset;

  /** Required when preset is "custom"; ignored otherwise. */
  @IsOptional()
  @IsDateString()
  from?: string;

  @IsOptional()
  @IsDateString()
  to?: string;

  @IsOptional()
  @IsIn(['csv', 'excel'])
  format?: 'csv' | 'excel';

  @IsOptional()
  @IsUUID()
  storeId?: string;

  @IsOptional()
  @IsUUID()
  customerId?: string;

  @IsOptional()
  @IsUUID()
  locationId?: string;
}
