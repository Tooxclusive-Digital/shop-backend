import { Module } from '@nestjs/common';
import { AuthModule } from 'src/domains/auth/auth.module';
import { DemoController } from './demo.controller';

/** The public demo's own channel (docs/demo/plan.md). */
@Module({
  imports: [AuthModule],
  controllers: [DemoController],
})
export class DemoChannelModule {}
