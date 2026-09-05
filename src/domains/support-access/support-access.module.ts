import { Module } from '@nestjs/common';
import { DrizzleModule } from 'src/infrastructure/drizzle/drizzle.module';
import { AuthModule } from 'src/domains/auth/auth.module';
import { PermissionsModule } from 'src/domains/iam/permissions/permissions.module';
import { SupportAccessService } from './services/support-access.service';
import { SupportAccessEmailService } from 'src/domains/notification/email/services/support-access.service';
import { ResendProvider } from 'src/domains/notification/email/resend.provider';

@Module({
  // AuthModule for TokenGeneratorService: impersonation tokens are minted
  // by the same service that mints normal ones, so they cannot drift
  // apart in secret, algorithm or shape.
  // PermissionsModule so an impersonated session carries the merchant's
  // real permissions — admin hides most of itself without them.
  imports: [DrizzleModule, AuthModule, PermissionsModule],
  providers: [SupportAccessService, SupportAccessEmailService, ResendProvider],
  exports: [SupportAccessService],
})
export class SupportAccessModule {}
