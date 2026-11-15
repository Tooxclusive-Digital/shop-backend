import {
  Body,
  Controller,
  Delete,
  HttpCode,
  HttpStatus,
  Ip,
  Post,
  Res,
  UseGuards,
} from '@nestjs/common';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { FastifyReply } from 'fastify';
import { LoginDto } from '../dto/login.dto';
import { GoogleLoginDto } from '../dto/google-login.dto';
import { AppleLinkDto, AppleLoginDto } from '../dto/apple-login.dto';
import { VerifyLoginDto } from '../dto/token.dto';
import { DeleteAccountDto } from '../dto/delete-account.dto';
import { JwtType, User } from 'src/domains/iam/types/user.type';
import { AuthService } from 'src/domains/auth/services';
import { RefreshJwtGuard } from '../../common/guards/refresh.guard';
import { CurrentUser } from '../../common/decorator/current-user.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';

@Controller('auth')
export class AuthLoginController {
  constructor(private readonly auth: AuthService) {}

  // No auth cookie: the tokens go back in the body and every client sends
  // them as a bearer header. CORS trusts merchants' own store domains
  // (infrastructure/cors/store-domain-hosts.ts), which is only safe while
  // the API takes no ambient credentials.
  //
  // ThrottlerGuard must be applied explicitly here — ThrottlerModule.forRoot
  // alone does not enforce @Throttle, see other controllers for the same note.
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 5, ttl: 600_000 } })
  @Post('login')
  @HttpCode(HttpStatus.OK)
  async login(@Body() dto: LoginDto, @Ip() ip: string) {
    const result = await this.auth.login(dto, ip);

    // short-circuit for 2FA setup/verify
    if ('status' in result) return result;

    const { user, backendTokens, permissions, onboardingCompleted } = result;

    return {
      success: true,
      message: 'Login successful',
      user,
      backendTokens,
      permissions,
      onboardingCompleted,
    };
  }

  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 5, ttl: 600_000 } })
  @Post('google')
  @HttpCode(HttpStatus.OK)
  async googleLogin(@Body() dto: GoogleLoginDto, @Ip() ip: string) {
    const result = await this.auth.loginWithGoogle(dto.idToken, ip);

    // unknown email — the UI routes to registration with the ticket
    if ('status' in result) return result;

    const { user, backendTokens, permissions, onboardingCompleted } = result;

    return {
      success: true,
      message: 'Login successful',
      user,
      backendTokens,
      permissions,
      onboardingCompleted,
    };
  }

  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 5, ttl: 600_000 } })
  @Post('apple')
  @HttpCode(HttpStatus.OK)
  async appleLogin(@Body() dto: AppleLoginDto, @Ip() ip: string) {
    const result = await this.auth.loginWithApple(dto, ip);

    // no linked or matching account: the UI offers signup, or connecting
    // an existing login, with the ticket
    if ('status' in result) return result;

    const { user, backendTokens, permissions, onboardingCompleted } = result;

    return {
      success: true,
      message: 'Login successful',
      user,
      backendTokens,
      permissions,
      onboardingCompleted,
    };
  }

  /** Connects an Apple ID (from an Apple signup ticket) to the signed-in user. */
  @UseGuards(JwtAuthGuard, ThrottlerGuard)
  @Throttle({ default: { limit: 10, ttl: 600_000 } })
  @Post('apple/link')
  @HttpCode(HttpStatus.OK)
  async appleLink(@CurrentUser() user: User, @Body() dto: AppleLinkDto) {
    return this.auth.linkApple(user, dto.ticket);
  }

  // 2FA
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 5, ttl: 600_000 } })
  @HttpCode(HttpStatus.OK)
  @Post('verify-code')
  async verifyLogin(@Body() dto: VerifyLoginDto, @Ip() ip: string) {
    const result = await this.auth.verifyCode(dto.tempToken, dto.code, ip);

    const { user, backendTokens, permissions, onboardingCompleted } = result;

    return {
      success: true,
      message: 'Login successful',
      user,
      backendTokens,
      permissions,
      onboardingCompleted,
    };
  }

  @UseGuards(RefreshJwtGuard, ThrottlerGuard)
  @Throttle({ default: { limit: 30, ttl: 600_000 } })
  @Post('refresh')
  async refreshToken(@CurrentUser() user: JwtType) {
    return this.auth.refreshToken(user);
  }

  @HttpCode(HttpStatus.OK)
  @UseGuards(JwtAuthGuard)
  @Post('logout')
  async logout(
    @CurrentUser() user: User,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const result = await this.auth.logout(user);

    // Login no longer sets this cookie; clearing it removes ones set
    // before that change.
    reply.clearCookie('Authentication', { path: '/' });

    return result;
  }

  @HttpCode(HttpStatus.OK)
  @UseGuards(JwtAuthGuard)
  @Delete('account')
  async deleteAccount(
    @CurrentUser() user: User,
    @Body() dto: DeleteAccountDto,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    await this.auth.deleteAccount(user, dto.password);

    reply.clearCookie('Authentication', { path: '/' });

    return { message: 'Account deleted successfully' };
  }
}
