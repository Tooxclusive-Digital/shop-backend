// src/domains/subscriptions/services/billing-recipients.service.ts
import { Inject, Injectable } from '@nestjs/common';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import {
  companies,
  companyRoles,
  users,
} from 'src/infrastructure/drizzle/schema';
import { NotificationPreferencesService } from 'src/domains/notification/preferences/notification-preferences.service';

/** Who hears about a company's SalesCenta billing: its active owner and
 *  accountants, minus anyone who has switched billing emails off. Shared by
 *  the billing cron and Paystack auto-renewal. */
@Injectable()
export class BillingRecipientsService {
  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly notificationPrefs: NotificationPreferencesService,
  ) {}

  async forCompany(
    companyId: string,
    roles: string[] = ['owner', 'accountant'],
  ) {
    const rows = await this.db
      .select({
        userId: users.id,
        email: users.email,
        firstName: users.firstName,
        lastName: users.lastName,
        companyName: companies.name,
        isOwner: sql<boolean>`${companyRoles.name} = 'owner'`,
      })
      .from(users)
      .innerJoin(companies, eq(users.companyId, companies.id))
      .innerJoin(companyRoles, eq(users.companyRoleId, companyRoles.id))
      .where(
        and(
          eq(users.companyId, companyId),
          eq(users.isActive, true),
          // Owner is too busy in a lot of these companies to see billing
          // reminders in time — accountant (if the company has one) gets
          // them too so payment lapses actually get caught.
          inArray(companyRoles.name, roles),
        ),
      )
      .execute();

    return this.notificationPrefs.filterEmailRecipients(rows, 'billing');
  }
}
