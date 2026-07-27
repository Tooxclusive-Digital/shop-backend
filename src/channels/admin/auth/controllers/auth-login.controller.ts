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
import { VerifyLoginDto } from '../dto/token.dto';
import { DeleteAccountDto } from '../dto/delete-account.dto';
import { JwtType, User } from 'src/channels/admin/common/types/user.type';
import { AuthService } from 'src/domains/auth/services';
import { RefreshJwtGuard } from '../../common/guards/refresh.guard';
import { CurrentUser } from '../../common/decorator/current-user.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';

@Controller('auth')
export class AuthLoginController {
  constructor(private readonly auth: AuthService) {}

  // ThrottlerGuard must be applied explicitly here — ThrottlerModule.forRoot
  // alone does not enforce @Throttle, see other controllers for the same note.
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 5, ttl: 600_000 } })
  @Post('login')
  @HttpCode(HttpStatus.OK)
  async login(
    @Body() dto: LoginDto,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Ip() ip: string,
  ) {
    const isProd = process.env.NODE_ENV === 'production';
    const result = await this.auth.login(dto, ip);

    // short-circuit for 2FA setup/verify
    if ('status' in result) return result;

    const { user, backendTokens, permissions, onboardingCompleted } = result;

    reply.setCookie('Authentication', backendTokens.refreshToken, {
      httpOnly: true,
      secure: isProd,
      sameSite: isProd ? 'none' : 'lax',
      path: '/',
    });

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
  async googleLogin(
    @Body() dto: GoogleLoginDto,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Ip() ip: string,
  ) {
    const isProd = process.env.NODE_ENV === 'production';
    const result = await this.auth.loginWithGoogle(dto.idToken, ip);

    // unknown email — the UI routes to registration with the ticket
    if ('status' in result) return result;

    const { user, backendTokens, permissions, onboardingCompleted } = result;

    reply.setCookie('Authentication', backendTokens.refreshToken, {
      httpOnly: true,
      secure: isProd,
      sameSite: isProd ? 'none' : 'lax',
      path: '/',
    });

    return {
      success: true,
      message: 'Login successful',
      user,
      backendTokens,
      permissions,
      onboardingCompleted,
    };
  }

  // 2FA
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 5, ttl: 600_000 } })
  @HttpCode(HttpStatus.OK)
  @Post('verify-code')
  async verifyLogin(
    @Body() dto: VerifyLoginDto,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Ip() ip: string,
  ) {
    const isProd = process.env.NODE_ENV === 'production';
    const result = await this.auth.verifyCode(dto.tempToken, dto.code, ip);

    const { user, backendTokens, permissions, onboardingCompleted } = result;

    reply.setCookie('Authentication', backendTokens.refreshToken, {
      httpOnly: true,
      secure: isProd,
      sameSite: isProd ? 'none' : 'lax',
      path: '/',
    });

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

    // optionally clear cookie on logout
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
