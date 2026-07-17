import { Module } from '@nestjs/common';
import { PlatformContentController } from './platform-content.controller';
import { PlatformContentModule } from 'src/domains/platform-content/platform-content.module';

@Module({
  imports: [PlatformContentModule],
  controllers: [PlatformContentController],
})
export class ContentChannelModule {}
