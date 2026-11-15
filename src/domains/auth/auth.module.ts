import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  UserService,
  TokenGeneratorService,
  AuthService,
  VerificationService,
  PasswordResetService,
} from './services';
import { JwtModule } from '@nestjs/jwt';
import { JwtStrategy } from './strategies/jwt.strategy';
import { AwsService } from 'src/infrastructure/aws/aws.service';
import { AuditService } from 'src/domains/audit/audit.service';
import { LoginVerificationService } from './services/login-verification.service';
import { InvitationsService } from './services/invitations.service';
import { SessionsService } from './services/sessions.service';
import { UserStoreAccessService } from './services/user-store-access.service';
import { UserLocationsService } from './services/user-locations.service';
import { AppleAuthService } from './services/apple-auth.service';
import { UserIdentitiesService } from './services/user-identities.service';
import { SubscriptionsModule } from 'src/domains/subscriptions/subscriptions.module';

@Module({
  imports: [
    JwtModule.registerAsync({
      useFactory: async (configService: ConfigService) => ({
        secret: configService.get<string>('JWT_SECRET'),
        signOptions: {
          expiresIn: `${configService.get('JWT_EXPIRATION')}s`,
        },
      }),
      inject: [ConfigService],
    }),
    // Deleting an account stops its Paystack auto-renewal first.
    SubscriptionsModule,
  ],
  providers: [
    UserService,
    TokenGeneratorService,
    AuthService,
    JwtStrategy,
    VerificationService,
    PasswordResetService,
    ConfigService,
    AwsService,
    AuditService,
    LoginVerificationService,
    InvitationsService,
    SessionsService,
    UserStoreAccessService,
    UserLocationsService,
    AppleAuthService,
    UserIdentitiesService,
  ],
  exports: [
    UserService,
    TokenGeneratorService,
    AuthService,
    JwtStrategy,
    VerificationService,
    PasswordResetService,
    ConfigService,
    AwsService,
    AuditService,
    LoginVerificationService,
    InvitationsService,
    SessionsService,
    UserStoreAccessService,
    UserLocationsService,
  ],
})
export class AuthModule {}
