import { Module } from '@nestjs/common';
import { NudgesController } from './nudges.controller';
import { NudgesModule } from 'src/domains/nudges/nudges.module';

@Module({
  imports: [NudgesModule],
  controllers: [NudgesController],
})
export class NudgesAdminModule {}
