import { Module } from '@nestjs/common';
import { PlatformContentService } from './platform-content.service';

@Module({
  providers: [PlatformContentService],
  exports: [PlatformContentService],
})
export class PlatformContentModule {}
