import { BadRequestException } from '@nestjs/common';

/**
 * Couriers the office can send a delivery out with
 * (docs/deliveries/tracking.md). Kwik is left off on purpose; it and the
 * bus-park waybills (GUO, ABC Transport) go under Other, with a name.
 */
export const COURIERS = [
  { key: 'gig', label: 'GIG Logistics' },
  { key: 'fez', label: 'Fez Delivery' },
  { key: 'redstar', label: 'Red Star Express' },
  { key: 'dhl', label: 'DHL' },
  { key: 'other', label: 'Other' },
] as const;

export type CourierKey = (typeof COURIERS)[number]['key'];

export function isCourierKey(value: unknown): value is CourierKey {
  return COURIERS.some((c) => c.key === value);
}

/** "GIG Logistics", or the name typed for Other. */
export function courierLabel(
  key: string | null | undefined,
  name?: string | null,
): string | null {
  if (!key) return null;
  if (key === 'other') return name?.trim() || 'Courier';
  return COURIERS.find((c) => c.key === key)?.label ?? name?.trim() ?? null;
}

export type CourierChoice = {
  courier: CourierKey;
  courierName: string | null;
  courierRef: string | null;
  label: string;
};

/**
 * The courier the office picked, checked: a known key, a name for Other,
 * and the courier's number if there is one (bus-park waybills often have
 * none). Null when no courier was picked.
 */
export function courierChoice(input: {
  courier?: string | null;
  courierName?: string | null;
  courierRef?: string | null;
}): CourierChoice | null {
  if (!input.courier) return null;
  if (!isCourierKey(input.courier)) {
    throw new BadRequestException('Choose a courier from the list.');
  }
  const name = input.courierName?.trim().slice(0, 80) || null;
  if (input.courier === 'other' && !name) {
    throw new BadRequestException('Type the courier’s name.');
  }
  return {
    courier: input.courier,
    courierName: input.courier === 'other' ? name : null,
    courierRef: input.courierRef?.trim().slice(0, 80) || null,
    label: courierLabel(input.courier, name)!,
  };
}
