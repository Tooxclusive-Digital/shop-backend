import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Ip,
  Post,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { RequestPasswordResetDto, TokenDto } from '../dto/token.dto';
import { PasswordResetDto } from '../dto/user-email.dto';
import {
  PasswordResetService,
  VerificationService,
} from 'src/domains/auth/services';
import { LoginVerificationService } from 'src/domains/auth/services/login-verification.service';
import { User } from 'src/domains/iam/types/user.type';

import { ResponseInterceptor } from 'src/infrastructure/interceptor/error-interceptor';
import { Audit } from 'src/channels/admin/audit/audit.decorator';
import { CurrentUser } from '../../common/decorator/current-user.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';

@Controller('auth')
export class AuthEmailController {
  constructor(
    private readonly verification: VerificationService,
    private readonly password: PasswordResetService,
    private readonly loginVerification: LoginVerificationService,
  ) {}

  // ThrottlerGuard must be applied explicitly here — ThrottlerModule.forRoot
  // alone does not enforce @Throttle.
  @UseGuards(JwtAuthGuard, ThrottlerGuard)
  @Throttle({ default: { limit: 5, ttl: 600_000 } })
  @Post('resend-verification-email')
  @UseInterceptors(ResponseInterceptor)
  async resendVerificationEmail(@CurrentUser() user: User) {
    await this.verification.generateVerificationToken(user.id);
    return { message: 'Verification email sent' };
  }

  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 5, ttl: 600_000 } })
  @Post('verify-email')
  @UseInterceptors(ResponseInterceptor)
  async verifyEmail(@Body() dto: TokenDto) {
    return this.verification.verifyToken(dto);
  }

  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 5, ttl: 600_000 } })
  @Post('password-reset')
  @Audit({ action: 'Password Reset Request', entity: 'User' })
  @UseInterceptors(ResponseInterceptor)
  async passwordReset(@Body() dto: RequestPasswordResetDto): Promise<void> {
    await this.password.generatePasswordResetToken(dto.email);
  }

  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 5, ttl: 600_000 } })
  @HttpCode(HttpStatus.OK)
  @Post('reset-password')
  @Audit({ action: 'Reset Password', entity: 'User' })
  @UseInterceptors(ResponseInterceptor)
  async resetPassword(@Body() dto: PasswordResetDto, @Ip() ip: string) {
    return this.password.resetPassword(dto.token, dto.password, ip);
  }

  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 5, ttl: 600_000 } })
  @HttpCode(HttpStatus.OK)
  @Post('invite-password-reset')
  @UseInterceptors(ResponseInterceptor)
  async resetInvitationPassword(@Body() dto: PasswordResetDto) {
    return this.password.invitationPasswordReset(dto.token, dto.password);
  }

  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 5, ttl: 600_000 } })
  @HttpCode(HttpStatus.OK)
  @UseInterceptors(ResponseInterceptor)
  @Post('resend-code')
  async resendCode(@Body('tempToken') token: string) {
    // The code goes to the inbox only. Returning it here would let anyone
    // holding the password skip the email step entirely.
    await this.loginVerification.regenerateVerificationToken(token);
    return { message: 'Verification code sent' };
  }
}
