import { IsIn } from 'class-validator';
import {
  PICKABLE_CHANNELS,
  type PickableChannel,
} from 'src/domains/commerce/orders/input/sales-channel.type';

export class SetOrderChannelDto {
  @IsIn(PICKABLE_CHANNELS)
  channel!: PickableChannel;
}
