// src/company-settings/settings/checkout.ts
import { CompanySettingSeed } from './types';

export const checkoutSettings: CompanySettingSeed[] = [
  { key: 'checkout.allow_guest_checkout', value: true },
  { key: 'checkout.require_phone', value: false },
  { key: 'checkout.enable_order_comments', value: true },
  // capture vs authorize-only; your payment integration will read this
  { key: 'checkout.auto_capture_payment', value: true },
  // how to handle cart expiration / abandoned carts (in minutes)
  { key: 'checkout.cart_ttl_minutes', value: 60 * 24 }, // 1 day

  // Whether the store's default tax applies to online orders.
  //
  // Separate from having a tax configured at all: a merchant may be VAT
  // registered and charging it at the till while deliberately not
  // charging it online, or may have set a rate up for quotes and
  // invoices without wanting it on the storefront. Defaults to false so
  // enabling it is a decision a merchant makes, never something that
  // starts charging their customers more without being asked.
  { key: 'checkout.charge_tax', value: false },
];
