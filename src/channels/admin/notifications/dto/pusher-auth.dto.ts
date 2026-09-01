import { IsNotEmpty, IsString } from 'class-validator';

// Field names match Pusher's client-side auth request body exactly
// (socket_id, channel_name) — this DTO is not free to rename them.
export class PusherAuthDto {
  @IsString()
  @IsNotEmpty()
  socket_id: string;

  @IsString()
  @IsNotEmpty()
  channel_name: string;
}
