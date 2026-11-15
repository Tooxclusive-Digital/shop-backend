import {
  Controller,
  HttpCode,
  HttpStatus,
  Ip,
  Post,
  ServiceUnavailableException,
  UseGuards,
} from '@nestjs/common';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { AuthService } from 'src/domains/auth/services';
import { DemoResetService } from 'src/domains/demo/seed/demo-reset.service';
import { PlatformAdminGuard } from '../platform/platform-admin.guard';

/**
 * The public demo's way in (docs/demo/plan.md). demo.salescenta.com calls
 * this on arrival and signs the visitor straight into the demo store, no
 * sign-up. Rate-limited per visitor; the demo account can do nothing
 * DemoInterceptor doesn't allow, so there's nothing else to guard.
 */
@Controller('demo')
export class DemoController {
  constructor(
    private readonly auth: AuthService,
    private readonly demoReset: DemoResetService,
  ) {}

  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 20, ttl: 600_000 } })
  @Post('enter')
  @HttpCode(HttpStatus.OK)
  async enter(@Ip() ip: string) {
    const result = await this.auth.signInPublicDemo(ip);
    if (!result) {
      throw new ServiceUnavailableException(
        'The demo store is being set up. Try again in a few minutes.',
      );
    }
    const { user, backendTokens, permissions, onboardingCompleted } = result;
    return {
      success: true,
      user,
      backendTokens,
      permissions,
      onboardingCompleted,
    };
  }

  /**
   * Rebuilds Ìtura now instead of waiting for the night (support app, or
   * the first build after deploying). Platform-only, behind the internal
   * key. Takes a minute or so.
   */
  @UseGuards(PlatformAdminGuard)
  @Post('reset')
  @HttpCode(HttpStatus.OK)
  reset() {
    return this.demoReset.reset();
  }
}
