import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { CustomerPrimaryGuard } from './customer-primary.guard';

/**
 * Lets everyone through, and sets request.customer when a signed-in
 * customer's token is sent. For pages a guest can use too (the website
 * chat), where knowing the customer helps but isn't required.
 */
@Injectable()
export class OptionalCustomerGuard implements CanActivate {
  constructor(private readonly primary: CustomerPrimaryGuard) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    try {
      await this.primary.canActivate(context);
    } catch {
      // No token, or not a valid one: a guest.
      context.switchToHttp().getRequest().customer = undefined;
    }
    return true;
  }
}
