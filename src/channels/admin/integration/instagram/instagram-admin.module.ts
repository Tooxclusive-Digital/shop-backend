import { Module } from '@nestjs/common';
import { InstagramModule } from 'src/domains/inbox/instagram/instagram.module';
import { InstagramController } from './instagram.controller';

/** Connecting Instagram, in Settings. */
@Module({
  imports: [InstagramModule],
  controllers: [InstagramController],
})
export class InstagramAdminModule {}
