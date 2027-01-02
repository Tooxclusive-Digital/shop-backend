// --- Core / tenant ---
export * from './schema/companies/companies.schema';
export * from './schema/companies/company-settings.schema';

// --- Auth / users ---
export * from './schema/auth/password-reset-token.schema';
export * from './schema/auth/verification-token.schema';
export * from './schema/auth/sessions.schema';
export * from './schema/auth/support-access-grant.schema';
export * from './schema/auth/user-identities.schema';

// --- IAM / roles & permissions ---
export * from './schema/iam/users.schema';
export * from './schema/iam/company-roles.schema';
export * from './schema/iam/company-role-permissions.schema';
export * from './schema/iam/permissions.schema';
export * from './schema/iam/api-keys.schema';
export * from './schema/iam/user-store-access.schema';
export * from './schema/iam/user-locations.schema';

// --- Audit Logs ---
export * from './schema/audit/audit.schema';

// Media
export * from './schema/content/media/media.schema';

// --- Enums ---
export * from './schema/enum.schema';

// --- Customers ---
export * from './schema/customers/customers.schema';
export * from './schema/customers/customer-addresses.schema';
export * from './schema/customers/customer-credentials.schema';
export * from './schema/customers/store-credit-entries.schema';

// ---------------------------------------------------------
//  STORES (multi-storefront support)
// ---------------------------------------------------------
export * from './schema/commerce/stores/stores.schema';
export * from './schema/commerce/stores/store-domains.schema';
export * from './schema/commerce/stores/store-locations.schema';

// Inventories
export * from './schema/commerce/inventory/inventory-transfers.schema';
export * from './schema/commerce/inventory/inventory-transfer-items.schema';
export * from './schema/commerce/inventory/variant-links.schema';
export * from './schema/commerce/inventory/inventory-locations.schema';
export * from './schema/commerce/inventory/inventory-items.schema';
export * from './schema/commerce/inventory/inventory-movements.schema';
export * from './schema/commerce/inventory/stock-counts.schema';

// CATALOGS
export * from './schema/catalogs/products.schema';
export * from './schema/catalogs/variants.schema';
export * from './schema/catalogs/options.schema';
export * from './schema/catalogs/product-colors.schema';
export * from './schema/catalogs/product-specs.schema';
export * from './schema/catalogs/option-value-images.schema';
export * from './schema/catalogs/images.schema';
export * from './schema/catalogs/categories.schema';
export * from './schema/catalogs/product-links.schema';
export * from './schema/catalogs/product-channels.schema';
export * from './schema/catalogs/bundle-items.schema';
export * from './schema/catalogs/bundle-components.schema';
export * from './schema/catalogs/bundle-settings.schema';
export * from './schema/catalogs/catalog.relations';
export * from './schema/catalogs/product-reviews.schema';
export * from './schema/catalogs/review-requests.schema';

// BOOKING (services catalog + staff availability + appointments)
export * from './schema/booking/booking.enums';
export * from './schema/booking/service-categories.schema';
export * from './schema/booking/services.schema';
export * from './schema/booking/service-images.schema';
export * from './schema/booking/service-addons.schema';
export * from './schema/booking/booking-resources.schema';
export * from './schema/booking/booking-availability.schema';
export * from './schema/booking/appointments.schema';
export * from './schema/booking/booking-payment-attempts.schema';
export * from './schema/booking/booking.relations';

// ---------------------------------------------------------
//  SHIPPING (Nigeria-first, expandable)
// ---------------------------------------------------------
export * from './schema/shipping/shipping.enums';
export * from './schema/shipping/shipping-zones.schema';
export * from './schema/shipping/shipping-zone-locations.schema';
export * from './schema/shipping/carriers.schema';
export * from './schema/shipping/shipping-rates.schema';
export * from './schema/shipping/shipping-rate-tiers.schema';
export * from './schema/shipping/shipping-options.schema';

// ---------------------------------------------------------
//  CARTS
// ---------------------------------------------------------
export * from './schema/commerce/cart/cart.enums';
export * from './schema/commerce/cart/carts.schema';
export * from './schema/commerce/cart/cart-items.schema';

//  ---------------------------------------------------------
//  CHECKOUTS
// ---------------------------------------------------------
export * from './schema/commerce/checkout/checkouts.schema';
export * from './schema/commerce/checkout/checkout-items.schema';
export * from './schema/commerce/checkout/pickup-locations.schema';
export * from './schema/commerce/checkout/checkout-payment-attempts.schema';

//  ---------------------------------------------------------
//  DISCOUNT CODES
// ---------------------------------------------------------
export * from './schema/commerce/discounts/discount-codes.schema';
export * from './schema/commerce/discounts/discount-code-redemptions.schema';

// ---------------------------------------------------------
//  ORDERS
// ---------------------------------------------------------
export * from './schema/commerce/orders/orders.schema';
export * from './schema/commerce/orders/order-items.schema';
export * from './schema/commerce/orders/order-custom-items.schema';
export * from './schema/commerce/orders/inventory-reservations.schema';
export * from './schema/commerce/orders/order-events.schema';
export * from './schema/commerce/orders/order-dispatch.schema';
export * from './schema/commerce/orders/order-deliveries.schema';
export * from './schema/commerce/orders/delivery-events.schema';
export * from './schema/commerce/orders/refunds.schema';
export * from './schema/commerce/orders/refund-items.schema';
export * from './schema/commerce/orders/returns.schema';
export * from './schema/commerce/orders/return-items.schema';
export * from './schema/commerce/orders/exchange-items.schema';
// ---------------------------------------------------------

//  QUOTE REQUESTS
export * from './schema/commerce/quotes/quote-requests.schema';
export * from './schema/commerce/quotes/quote-branding.schema';

// INVOICE
export * from './schema/finance/invoice/invoice-series.schema';
export * from './schema/finance/invoice/invoices.schema';
export * from './schema/finance/invoice/invoice-lines.schema';
export * from './schema/finance/invoice/invoice-line-taxes.schema';
export * from './schema/finance/invoice/invoice-lines.schema';
export * from './schema/finance/invoice/invoice-documents.schema';
export * from './schema/finance/invoice/invoice-branding.schema';
export * from './schema/finance/invoice/invoice-templates.schema';
export * from './schema/finance/invoice/invoice-public-links.schema';
export * from './schema/finance/company-bank-accounts.schema';

// PAYMENTS
export * from './schema/finance/payment/payments.schema';
export * from './schema/finance/payment/payment-allocations.schema';
export * from './schema/finance/payment/payment-files.schema';
export * from './schema/finance/payment/payment-provider-events.schema';
export * from './schema/finance/payment/payment-receipts.schema';
export * from './schema/finance/payment/payment-methods.schema';
export * from './schema/finance/bank-accounts.schema';
export * from './schema/finance/payment/payment-provider-connections.schema';
export * from './schema/finance/payment/payment-links.schema';
export * from './schema/finance/payment/payouts.schema';
export * from './schema/finance/payment/merchant-wallet-entries.schema';
// TAXES
export * from './schema/finance/tax/taxes.schema';

// BLOG POSTS
export * from './schema/content/blog/blog.schema';

// PLATFORM CONTENT (SaaS-owned blog/tips, separate from merchant blogPosts)
export * from './schema/platform-content/platform-content.schema';

// ANALYTICS
export * from './schema/analytics/analytics-tags.schema';
export * from './schema/analytics/storefront-events.schema';
export * from './schema/analytics/storefront-sessions.schema';

// Storefront
export * from './schema/storefront/storefront-configs.schema';
export * from './schema/storefront/configs.schema';

// Mail
export * from './schema/mail/subscribers.schema';
export * from './schema/mail/contact-messages.schema';

// Integrations
export * from './schema/integrations/analytics/analytics-integration.schema';
export * from './schema/integrations/zoho/zoho-connections.schema';
export * from './schema/integrations/centahr/centahr.schema';
export * from './schema/integrations/google-calendar/google-calendar-connections.schema';

// Support
export * from './schema/support/feedback.schema';

// Notifications
export * from './schema/notifications/notifications.schema';
export * from './schema/notifications/announcements.schema';
export * from './schema/notifications/device-tokens.schema';
export * from './schema/notifications/notification-preferences.schema';

// Credits
export * from './schema/credits/credit-balance.schema';
export * from './schema/credits/credit-transactions.schema';

// Email Marketing
export * from './schema/campaigns/campaigns.schema';
export * from './schema/campaigns/campaign-events.schema';
export * from './schema/campaigns/email-sender-config.schema';

// src/infrastructure/drizzle/schema.ts — add these exports
export * from './schema/subscriptions/subscription-plans.schema';
export * from './schema/subscriptions/company-subscriptions.schema';
export * from './schema/subscriptions/credit-topup-requests.schema';
export * from './schema/subscriptions/subscription-invoices.schema';

// Loyalty
export * from './schema/loyalty/loyalty-settings.schema';
export * from './schema/loyalty/loyalty-ledger.schema';
export * from './schema/loyalty/loyalty-balances.schema';

// Assistant (Zuri)
export * from './schema/assistant/assistant-logs.schema';
export * from './schema/assistant/assistant-sessions.schema';
export * from './schema/assistant/assistant-actions.schema';

// Agent (Temi, the customer-facing sales agent)
export * from './schema/agent/agent-settings.schema';
export * from './schema/agent/agent-logs.schema';

// Inbox (conversations with customers: the website chat, later Instagram
// and WhatsApp)
export * from './schema/inbox/messaging-channels.schema';
export * from './schema/inbox/conversations.schema';

// Nudges (proactive merchant insights)
export * from './schema/nudges/nudges.schema';
export * from './schema/subscriptions/subscription-addons.schema';
export * from './schema/subscriptions/subscription-invoice-counters.schema';
export * from './schema/booking/booking-locations.schema';
export * from './schema/expenses/expenses.schema';

// Exchange rates (display-only currency conversion)
export * from './schema/fx/exchange-rates.schema';

// Follow-ups (sales pipeline)
export * from './schema/pipeline/pipeline.schema';

// Automations (what each store has SalesCenta do by itself)
export * from './schema/automations/automations.schema';

// Platform health (how the scheduled jobs and daily checks last went)
export * from './schema/platform-health/platform-health.schema';
