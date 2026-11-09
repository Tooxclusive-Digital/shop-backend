type OrderEventLike = {
  message?: string | null;
  actorName?: string | null;
};

/**
 * For the Expo admin app, whose Audit Trail prints each event's type,
 * message and date and nothing else: who did it goes on the end of the
 * message, so it shows without an app release. The admin reads `actorName`
 * itself and doesn't come through here. A release that shows `actorName`
 * would print the name twice, so it needs this removed for its version.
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
