import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import { and, eq } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db as DbType } from 'src/infrastructure/drizzle/types/drizzle';
import {
  appointments,
  inventoryLocations,
  services,
} from 'src/infrastructure/drizzle/schema';
import { User } from 'src/channels/admin/common/types/user.type';
import { ManualOrdersService } from './manual-orders.service';

type TxOrDb = DbType | any;

/**
 * Bridges booking deposits into the commerce order/payment system. Lives
 * here (not in the booking domain) so booking never has to import
 * ManualOrdersService/PaymentService — commerce is the one side allowed
 * to depend on booking, matching appointments.schema.ts's documented
 * soft-reference direction (appointments.orderId has no FK).
 *
 * Deliberately lazy: no order exists for an appointment until the first
 * deposit is actually recorded. Creating an order at booking time would
 * mean an order for every appointment, most of which never get paid —
 * see booking-checkout.service.ts's own "no order or payment record is
 * created here" comment for the same reasoning applied to booking time.
 */
@Injectable()
export class AppointmentOrdersService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DbType,
    private readonly manualOrders: ManualOrdersService,
  ) {}

  /**
   * Idempotent: if the appointment already has an orderId, returns it
   * without creating anything new. Must run inside the same transaction
   * as the payment recording that triggers it, so a failure after order
   * creation but before the payment lands leaves the appointment with an
   * orderId but no payment — recoverable, since retrying just records the
   * payment against the now-existing order (still idempotent).
   */
  async ensureOrderForAppointment(
    tx: TxOrDb,
    companyId: string,
    appointmentId: string,
    actor?: User,
    ip?: string,
  ): Promise<{ orderId: string; created: boolean }> {
    const [appointment] = await tx
      .select()
      .from(appointments)
      .where(
        and(
          eq(appointments.companyId, companyId),
          eq(appointments.id, appointmentId),
        ),
      )
      .for('update')
      .execute();

    if (!appointment) {
      throw new BadRequestException('Appointment not found');
    }

    if (appointment.orderId) {
      return { orderId: appointment.orderId, created: false };
    }

    if (appointment.status === 'cancelled') {
      throw new BadRequestException(
        'Cannot create an order for a cancelled appointment',
      );
    }

    const service = await tx.query.services.findFirst({
      where: and(
        eq(services.companyId, companyId),
        eq(services.id, appointment.serviceId),
      ),
    });

    // A service-only order has no real inventory concern, but
    // createManualOrder requires an origin location — carry the store's
    // first active one. It's never actually read for a service line
    // (addServiceItem never reserves stock), just satisfies the column.
    const [origin] = await tx
      .select({ id: inventoryLocations.id })
      .from(inventoryLocations)
      .where(
        and(
          eq(inventoryLocations.companyId, companyId),
          eq(inventoryLocations.storeId, appointment.storeId),
          eq(inventoryLocations.isActive, true),
        ),
      )
      .limit(1)
      .execute();

    if (!origin) {
      throw new BadRequestException(
        'Store has no active inventory location — add one before recording a deposit',
      );
    }

    const order = await this.manualOrders.createManualOrder(
      companyId,
      {
        storeId: appointment.storeId,
        customerId: appointment.customerId ?? null,
        currency: appointment.currency,
        channel: 'manual',
        sourceType: 'booking',
        originInventoryLocationId: origin.id,
      },
      actor,
      ip,
      { tx },
    );

    await this.manualOrders.addServiceItem(
      companyId,
      {
        orderId: order.id,
        serviceId: appointment.serviceId,
        appointmentId: appointment.id,
        name: service?.name ?? 'Service',
        unitPrice: (appointment.priceMinor ?? 0) / 100,
      },
      actor,
      ip,
      { tx },
    );

    // Addon lines from the snapshot taken at booking time — never
    // re-fetch service_addons here, prices may have changed since.
    const meta = (appointment.metadata ?? {}) as {
      addons?: { id?: string; name: string; priceMinor: number }[];
    };
    for (const addon of meta.addons ?? []) {
      await this.manualOrders.addServiceItem(
        companyId,
        {
          orderId: order.id,
          serviceId: null,
          appointmentId: appointment.id,
          name: addon.name,
          unitPrice: (addon.priceMinor ?? 0) / 100,
        },
        actor,
        ip,
        { tx },
      );
    }

    await tx
      .update(appointments)
      .set({ orderId: order.id, updatedAt: new Date() })
      .where(
        and(
          eq(appointments.companyId, companyId),
          eq(appointments.id, appointmentId),
        ),
      )
      .execute();

    return { orderId: order.id, created: true };
  }
}
