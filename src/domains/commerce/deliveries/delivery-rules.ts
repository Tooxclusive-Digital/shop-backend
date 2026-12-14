import type {
  DeliveryFailedReason,
  DeliveryStatus,
} from 'src/infrastructure/drizzle/schema';

/**
 * When an order needs one of the store's riders, and what its delivery
 * should be (docs/deliveries/plan.md). Pure, so the rules are tested on
 * their own; DeliveriesService applies them.
 */

/** The goods have left the shelf: dispatch confirmed or fulfilled. */
const PACKED = ['fulfilled', 'dispatched'];

/** Sent for dispatch, or further along. */
const AT_OR_PAST_DISPATCH = ['awaiting_dispatch', ...PACKED];

/** Over: no delivery to make. */
const ENDED = ['cancelled', 'refunded'];

export type OrderForDelivery = {
  status: string;
  deliveryMethodType: string | null;
  paidAt: Date | string | null;
};

export type DeliveryNeed =
  /** Nothing to do: no delivery, and none should be made. */
  | { kind: 'none' }
  /** Should have an open delivery, packed or not. */
  | { kind: 'open'; packed: boolean }
  /** An open delivery should be called off. */
  | { kind: 'cancel' };

/**
 * An order needs delivery when it goes to an address and is paid in full
 * or sent for dispatch, whichever comes first. A completed order is
 * history: it never gets a new one.
 */
export function deliveryNeed(order: OrderForDelivery): DeliveryNeed {
  if (ENDED.includes(order.status)) return { kind: 'cancel' };
  if (order.deliveryMethodType !== 'shipping') return { kind: 'cancel' };
  if (order.status === 'completed') return { kind: 'none' };

  const packed = PACKED.includes(order.status);
  const paid = !!order.paidAt || order.status === 'paid';
  if (paid || AT_OR_PAST_DISPATCH.includes(order.status)) {
    return { kind: 'open', packed };
  }
  return { kind: 'none' };
}

/** Still to be delivered: a rider can hold it, a manager can cancel it. */
export const OPEN_STATUSES: DeliveryStatus[] = ['waiting', 'ready', 'out'];

export function isOpen(status: DeliveryStatus) {
  return OPEN_STATUSES.includes(status);
}

/** Five wrong codes and the rider must use the photo and name instead. */
export const MAX_CODE_ATTEMPTS = 5;

export const FAILED_REASONS: Record<DeliveryFailedReason, string> = {
  not_home: 'Not home',
  wrong_address: 'Wrong address',
  refused: 'Refused',
  unreachable: "Couldn't reach them",
  other: 'Other',
};

export function isFailedReason(value: string): value is DeliveryFailedReason {
  return Object.prototype.hasOwnProperty.call(FAILED_REASONS, value);
}

/** "Lekki, Lagos" from an order address, for cards and alerts. */
export function areaOf(address: Record<string, any> | null | undefined) {
  if (!address) return null;
  const parts = [address.city, address.state]
    .map((v) => (typeof v === 'string' ? v.trim() : ''))
    .filter(Boolean);
  return parts.length ? [...new Set(parts)].join(', ') : null;
}

/** One line of an order address, for the customer's email. */
export function addressLine(address: Record<string, any> | null | undefined) {
  if (!address) return null;
  const parts = [
    address.address1,
    address.address2,
    address.city,
    address.state,
  ]
    .map((v) => (typeof v === 'string' ? v.trim() : ''))
    .filter(Boolean);
  return parts.length ? parts.join(', ') : null;
}

/**
 * Who goes out with a delivery. A name (someone without an account) or a
 * rider id chosen by the office wins; with neither, whoever has it keeps
 * it, and a delivery nobody has goes to the person pressing the button.
 * `forOther` is a step taken for someone else, which only managers may
 * do; `heldByOther` says someone else already had it.
 */
export function whoTakesIt(input: {
  actorId: string;
  assignedUserId: string | null;
  riderName: string | null;
  riderId?: string | null;
  named?: string | null;
}) {
  const heldByOther =
    (!!input.assignedUserId && input.assignedUserId !== input.actorId) ||
    !!input.riderName;
  const named = input.named?.trim().slice(0, 80) || null;
  const holder: { userId: string | null; name: string | null } = named
    ? { userId: null, name: named }
    : input.riderId
      ? { userId: input.riderId, name: null }
      : heldByOther
        ? { userId: input.assignedUserId, name: input.riderName }
        : { userId: input.actorId, name: null };
  return { ...holder, forOther: holder.userId !== input.actorId, heldByOther };
}

/**
 * Delivered straight from packed, without going out: it was handed over
 * at the shop, or the rider never tapped "I'm taking it". The same people
 * who could send it out may: whoever has it, a manager, or anyone who
 * takes deliveries when nobody has it yet.
 */
export function mayDeliverFromPacked(who: {
  mine: boolean;
  manager: boolean;
  takes: boolean;
  held: boolean;
}) {
  return who.mine || who.manager || (who.takes && !who.held);
}

/**
 * The proof for a delivery marked delivered without going out. A store
 * using codes never sent one, so a photo and who took it stand in, and a
 * manager checks it. Otherwise the store's own tap or photo; a courier's
 * is confirmed by the office, who has no photo.
 */
export function proofFromPacked(
  proof: 'tap' | 'photo' | 'code',
  courier: boolean,
): 'tap' | 'photo' | 'photo_and_name' {
  if (courier) return 'tap';
  return proof === 'code' ? 'photo_and_name' : proof;
}
