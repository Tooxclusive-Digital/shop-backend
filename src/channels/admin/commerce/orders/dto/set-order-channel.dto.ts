import { IsIn } from 'class-validator';
import {
  SALES_CHANNELS,
  type SalesChannel,
} from 'src/domains/commerce/orders/input/sales-channel.type';

export class SetOrderChannelDto {
  // 'pos' too, so a till sale put down as WhatsApp can go back to the
  // till; channelLockedReason refuses it for any other order.
  @IsIn(SALES_CHANNELS)
  channel!: SalesChannel;
}
