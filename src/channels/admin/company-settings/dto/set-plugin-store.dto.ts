import { IsBoolean, IsInt, IsOptional } from 'class-validator';

/** One store's choice for a plugin turned on store by store. */
export class SetPluginStoreDto {
  @IsOptional()
  @IsBoolean()
  enabled?: boolean;

  /** Checked against the plugin's own options in the service. */
  @IsOptional()
  @IsInt()
  minimum?: number;
}
