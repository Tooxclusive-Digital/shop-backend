import { Module } from '@nestjs/common';
import { AuthModule } from 'src/domains/auth/auth.module';
import { DemoSeedModule } from 'src/domains/demo/seed/demo-seed.module';
import { DemoController } from './demo.controller';

/** The public demo's own channel (docs/demo/plan.md). */
@Module({
  imports: [AuthModule, DemoSeedModule],
  controllers: [DemoController],
})
export class DemoChannelModule {}
