import { IsBoolean, IsIn } from 'class-validator';
import { PLUGIN_KEYS } from 'src/domains/company-settings/plugins.registry';

export class SetPluginDto {
  @IsIn(PLUGIN_KEYS)
  key: (typeof PLUGIN_KEYS)[number];

  @IsBoolean()
  enabled: boolean;
}
