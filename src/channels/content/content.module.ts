import { Module } from '@nestjs/common';
import { PlatformContentController } from './platform-content.controller';
import { PlatformModule } from 'src/domains/platform/platform.module';

@Module({
  imports: [PlatformModule],
  controllers: [PlatformContentController],
})
export class ContentChannelModule {}
