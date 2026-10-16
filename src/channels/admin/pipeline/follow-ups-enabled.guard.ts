import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { CompanySettingsService } from 'src/domains/company-settings/company-settings.service';
import { AuthenticatedRequest } from '../common/types/custom-request.interface';

/**
 * Every pipeline route needs the Follow-ups plugin available: switched on
 * and paid for. Runs after JwtAuthGuard, which puts the user on the
 * request. Deals stay in the database while it's off, and come back when
 * a renewal turns it on again.
 */
@Injectable()
export class FollowUpsEnabledGuard implements CanActivate {
  constructor(private readonly companySettings: CompanySettingsService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const companyId = request.user?.companyId;
    if (
      !companyId ||
      !(await this.companySettings.isPluginEnabled(companyId, 'follow_ups'))
    ) {
      throw new ForbiddenException(
        'Follow-ups is off for this company. Turn it on in Plugins.',
      );
    }
    return true;
  }
}
