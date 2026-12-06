export const PermissionKeys = [
  // setup
  'setup.create',
  'setup.update',
  'setup.complete',

  // Products / Catalog
  'products.read', // basic product data lookup (e.g. referencing a product in a campaign) — not the catalog management UI
  'products.catalog.read', // access to the Products/Bundles/Barcodes management pages
  'products.create',
  'products.update',
  'products.delete',
  'products.publish',
  'products.manage_media',
  'products.manage_seo',

  'categories.read', // basic category data lookup (e.g. product form dropdowns) — not the Collections management page
  'categories.catalog.read', // access to the Collections management page
  'categories.create',
  'categories.update',
  'categories.delete',

  'attributes.read',
  'attributes.manage',

  // Bookings — Services catalog
  'bookings.services.read',
  'bookings.services.create',
  'bookings.services.update',
  'bookings.services.delete',

  // Bookings — Staff/resources & availability
  'bookings.resources.read',
  'bookings.resources.create',
  'bookings.resources.update',
  'bookings.resources.delete',
  'bookings.availability.read',
  'bookings.availability.update',

  // Bookings — Appointments
  'bookings.appointments.read',
  'bookings.appointments.create',
  'bookings.appointments.update',

  'reviews.read',
  'reviews.moderate',

  // Inventory / Locations & Stock
  'inventory.read', // View combined inventory state
  'inventory.items.read', // View stock per variant/location
  'inventory.items.update', // Manually change stock
  'inventory.adjust', // Can adjust inventory generally
  'inventory.manage_rules', // Allocation rules, safety stock rules
  'inventory.dispatches.read', // Access to the Dispatches fulfillment page

  // Inventory Locations
  'locations.read',
  'locations.create',
  'locations.update',
  'locations.delete',
  'locations.all', // Act at every location without being assigned, see every location's orders, switch a till's location
  'inventory.locations.assign', // Assign locations to stores

  // Inventory Transfers
  'inventory.transfer', // Global permission for transfers
  'inventory.transfers.read',
  'inventory.transfers.create',
  'inventory.transfers.update',
  'inventory.transfers.delete',
  // The steps, each done by its own side (docs/transfers/plan.md). The
  // old status change (update) stays for the shipped Expo app.
  'inventory.transfers.request', // a Sales Lead asks for stock
  'inventory.transfers.dispatch', // the origin accepts, declines, sends
  'inventory.transfers.receive', // the destination counts what arrived
  'inventory.transfers.resolve', // a manager settles a shortfall, recalls

  // Inventory Adjustments
  'inventory.adjustments.read',
  'inventory.adjustments.create',
  'inventory.adjustments.approve',

  // Orders & Fulfillment
  'orders.read',
  'orders.create',
  'orders.update',
  'orders.refund',
  'orders.cancel',

  // Manual Orders
  'orders.manual.create',
  'orders.manual.edit',
  'orders.manual.delete',

  'fulfillment.manage',
  'fulfillment.manage_returns',

  // Deliveries by the company's own riders (docs/deliveries/plan.md)
  'deliveries.read', // the queue and a delivery's detail, at your locations
  'deliveries.take', // claim, out for delivery, delivered, couldn't deliver
  'deliveries.manage', // assign, cancel, resend the code, every location

  // Customers
  'customers.read',
  'customers.create',
  'customers.update',
  'customers.delete',
  // Add or take away store credit by hand (docs/store-credit/plan.md).
  'customers.credit.adjust',

  // Discounts / Promotions
  'discounts.read', // read discount data (e.g. applying a code at checkout) — not the discounts management page
  'discounts.manage_view', // access to the Discounts management page
  'discounts.create',
  'discounts.update',
  'discounts.delete',

  'promotions.manage',

  // Campaigns (email marketing)
  'campaigns.read',
  'campaigns.manage',

  // Credits (SMS/email sending credits)
  'credits.read',
  'credits.manage',

  // Subscription — our own billing relationship with the merchant.
  // Split from credits.* because that key names message credits, and
  // granting someone the ability to top those up should not also let
  // them renew or cancel the company's subscription.
  'subscription.read',
  'subscription.manage',

  // Loyalty program
  'loyalty.read',
  'loyalty.manage',

  // Payments
  'payments.read',
  'payments.manage_providers',
  'payments.capture',
  'payments.refund',
  'payments.write',

  // Settings
  'settings.read',
  'settings.manage_general',
  'settings.manage_checkout',
  'settings.manage_payments',
  'settings.manage_tax',
  'settings.manage_security',
  'settings.manage_storefront',

  // Stores / Channels
  'stores.read',
  'stores.create',
  'stores.update',
  'stores.delete',
  'stores.manage_domains',

  // Storefront
  'storefront.manage_theme',
  'storefront.manage_menus',
  'storefront.manage_pages',
  'storefront.manage_banners',

  // IAM / Users
  'users.read',
  'users.invite',
  'users.update_roles',
  'users.delete',

  // Audit
  'audit.logs.read',
  'audit.auth.read',

  // Permissions
  'permissions.read',
  'permissions.manage',
  'roles.read',
  'roles.manage',

  // Cart
  'carts.create',
  'carts.read',
  'carts.update',
  'carts.items.create',
  'carts.items.update',
  'carts.items.delete',

  // Shipping – Zones
  'shipping.zones.read',
  'shipping.zones.create',
  'shipping.zones.update',
  'shipping.zones.delete',

  // Shipping – Carriers
  'shipping.carriers.read',
  'shipping.carriers.create',
  'shipping.carriers.update',
  'shipping.carriers.delete',

  // Shipping – Rates
  'shipping.rates.read',
  'shipping.rates.create',
  'shipping.rates.update',
  'shipping.rates.delete',

  // Invoice Templates (system templates)
  'billing.invoiceTemplates.read',
  'billing.invoiceTemplates.preview', // preview html/pdf
  'billing.invoiceTemplates.seed', // seed system templates (admin only)

  // Branding (company/store selection)
  'billing.invoiceBranding.read',
  'billing.invoiceBranding.update',

  // Invoices
  'billing.invoices.read', // list + view invoice + lines
  'billing.invoices.create', // create draft (manual)
  'billing.invoices.createFromOrder', // create draft from order (if you keep endpoint)
  'billing.invoices.updateDraft', // edit draft invoice + lines (qty/price/tax/discount, etc)
  'billing.invoices.recalculate', // explicitly recalc totals (if you expose endpoint)
  'billing.invoices.issue', // issue/finalize invoice
  'billing.invoices.void', // void/cancel issued invoice (accounting action)

  // Documents / PDF
  'billing.invoices.pdf.preview', // preview templates as pdf/html using sample data
  'billing.invoices.pdf.generate', // generate PDF for a real invoice (upload + persist doc)
  'billing.invoices.documents.read', // list invoice documents history (optional)

  // Payments
  'billing.payments.read', // list + view payment + allocations
  'billing.payments.create', // record manual payment / create pending bank transfer
  'billing.payments.confirm', // confirm pending payment (bank transfer)
  'billing.payments.allocate', // allocate a payment to invoice(s) (if separate endpoint)
  'billing.payments.refund', // refund logic (future)

  // Taxes
  'billing.taxes.read',
  'billing.taxes.create',
  'billing.taxes.update',
  'billing.taxes.delete',

  // Expenses — money going out, with its own categories and suppliers.
  // Kept separate from billing.* because a merchant may well let someone
  // record spending without giving them access to invoices and payments.
  'expenses.read',
  'expenses.create',
  'expenses.update',
  'expenses.delete',

  // Blogs
  'blog.posts.read',
  'blog.posts.create',
  'blog.posts.update',
  'blog.posts.publish',
  'blog.posts.delete',

  // Media
  'media.upload',
  'media.delete',

  // Analytics
  'analytics.write',
  'analytics.read',

  // Reports — separate from analytics.read because they are different
  // jobs: analytics is reading figures on screen, reports is generating
  // a file of underlying records to send on. A finance role may need one
  // without the other.
  'reports.read', // every report
  // One side of the catalogue each, for roles that should see only that:
  // finance is sales, receivables, payments, tax and expenses; inventory
  // is stock and the catalogue. reports.read still opens both.
  'reports.finance',
  'reports.inventory',

  // Quotes
  'quotes.read',
  'quotes.create',
  'quotes.update',
  'quotes.delete',

  // Deals (Follow-ups). What a person sees is set by their role:
  // deals.read is the deals they own or were added to, deals.read_all is
  // every deal in their stores (and changing a deal's owner).
  'deals.read',
  'deals.read_all',
  'deals.create',
  'deals.update',
  'deals.settings', // stages, templates and pipeline settings

  // Chats (the inbox: the website chat, later Instagram and WhatsApp).
  // read sees every chat in their stores, reply answers and takes over
  // from the agent, manage assigns and closes.
  'inbox.read',
  'inbox.reply',
  'inbox.manage',

  // Mails
  'mail.subscribers.read',
  'mail.subscribers.update',
  'mail.messages.read',
  'mail.messages.update',

  // Integrations - Analytics
  'integrations.analytics.read',
  'integrations.analytics.update',
  'integrations.zoho.read',
  'integrations.zoho.update',
  'integrations.google-calendar.read',
  'integrations.google-calendar.update',
];
