type OrderEventLike = {
  message?: string | null;
  actorName?: string | null;
};

/**
 * For the Expo admin app up to 2.0.0, whose Audit Trail prints each
 * event's type, message and date and nothing else: who did it goes on the
 * end of the message, so it shows without an app release. The admin, and
 * the app from 2.0.1, read `actorName` themselves and don't come through
 * here (orders.controller's get). Delete this once 2.0.0 and earlier have
 * left the phones.
 *
 * Events no staff member did (no `actorName`) are left as they are.
 */
export function actorInAppMessage<T extends { events?: OrderEventLike[] }>(
  order: T,
): T {
  if (!order.events?.some((e) => e.actorName)) return order;

  return {
    ...order,
    events: order.events.map((e) =>
      e.actorName
        ? {
            ...e,
            message: e.message
              ? `${e.message} · by ${e.actorName}`
              : `By ${e.actorName}`,
          }
        : e,
    ),
  };
}
