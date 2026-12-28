import {
  CanActivate,
  ConflictException,
  ExecutionContext,
  Inject,
  Injectable,
} from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import { SampleShopService } from 'src/domains/storefront-config/services/sample-shop.service';
import { stores } from 'src/infrastructure/drizzle/schema';

/**
 * On whatever starts a checkout or a booking (filling a basket is fine
 * anywhere): refuses it until the
 * shop has opened, while the merchant has it offline, and in a demo shop that
 * shows samples. Finishing a
 * payment already made is never stopped. Runs after StorefrontGuard.
 */
@Injectable()
export class ShopOpenGuard implements CanActivate {
  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly samples: SampleShopService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const { storeId } = context.switchToHttp().getRequest();
    const [store] = await this.db
      .select({
        pausedAt: stores.storefrontPausedAt,
        showsSamples: stores.showsSamples,
      })
      .from(stores)
      .where(eq(stores.id, storeId))
      .limit(1)
      .execute();

    if (store?.pausedAt)
      throw new ConflictException(
        'This shop is closed at the moment. Please check back soon.',
      );
    if (store?.showsSamples)
      throw new ConflictException(
        'This is a demo shop, so nothing can be bought or booked here.',
      );
    if (await this.samples.isUnopened(storeId))
      throw new ConflictException(
        "This shop isn't open yet, so nothing can be bought or booked here.",
      );
    return true;
  }
}
