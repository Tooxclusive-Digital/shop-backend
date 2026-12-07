import { IsIn } from 'class-validator';

export class SetStoreDeliveryProofDto {
  @IsIn(['tap', 'photo', 'code'])
  mode: 'tap' | 'photo' | 'code';
}
