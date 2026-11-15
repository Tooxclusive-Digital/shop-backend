import { Global, Module } from '@nestjs/common';
import { DemoPolicyService } from './demo-policy.service';
import { DemoInterceptor } from './demo.interceptor';

/**
 * The public demo (docs/demo/plan.md). Global, because the email, SMS and
 * payment senders across the app ask DemoPolicyService before reaching
 * the outside world.
 */
@Global()
@Module({
  providers: [DemoPolicyService, DemoInterceptor],
  exports: [DemoPolicyService, DemoInterceptor],
})
export class DemoModule {}
