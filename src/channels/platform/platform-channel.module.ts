import { Module } from '@nestjs/common';
import { PlatformModule } from 'src/domains/platform/platform.module';
import { PlatformController } from './platform.controller';

@Module({
  imports: [PlatformModule],
  controllers: [PlatformController],
})
export class PlatformChannelModule {}
