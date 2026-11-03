import { IsBoolean } from 'class-validator';

export class SetStoreDirectFulfilmentDto {
  @IsBoolean()
  enabled: boolean;
}
