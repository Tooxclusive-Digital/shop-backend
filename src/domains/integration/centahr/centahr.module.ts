import { Module } from '@nestjs/common';
import { AuthModule } from 'src/domains/auth/auth.module';
import { SubscriptionsModule } from 'src/domains/subscriptions/subscriptions.module';
import { PipelineModule } from 'src/domains/pipeline/pipeline.module';
import { CentahrConnectService } from './centahr-connect.service';
import { CentahrStaffService } from './centahr-staff.service';
import { CentahrIdempotencyService } from './centahr-idempotency.service';

/**
 * SalesCenta's side of the CentaHR connection
 * (workspace/docs/unification/phase-2-api.md): connecting a company, and
 * the staff calls CentaHR makes once it is.
 */
@Module({
  imports: [AuthModule, SubscriptionsModule, PipelineModule],
  providers: [
    CentahrConnectService,
    CentahrStaffService,
    CentahrIdempotencyService,
  ],
  exports: [
    CentahrConnectService,
    CentahrStaffService,
    CentahrIdempotencyService,
  ],
})
export class CentahrModule {}
