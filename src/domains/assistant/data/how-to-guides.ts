// Static how-to knowledge base for Zuri's get_how_to_guide tool.
//
// This exists because free-generating admin instructions from the model's
// own guess is unreliable and drifts from the real UI as it changes. Each
// entry here was verified against the actual page/feature/form code at the
// time it was written — route, step order, and field labels all come from
// reading the real components, not assumption. When a UI flow in
// admin/src changes, this file needs a matching update or Zuri will start
// giving stale instructions again.
export type HowToGuide = {
  id: string;
  title: string;
  keywords: string[];
  route: string;
  steps: string[];
  gotchas: string | null;
  /**
   * Mobile-app variant. `available: false` = the flow doesn't exist in the
   * app (web dashboard only). `steps` describe the app's own navigation
   * (tabs + the More menu), verified against the app's screens. When
   * omitted entirely, the web steps are served with no substitute.
   */
  mobile?: {
    available?: false;
    steps?: string[];
    gotchas?: string | null;
  };
};

export const HOW_TO_GUIDES: HowToGuide[] = [
  {
    id: 'onboarding_checklist',
    title: 'Finish store setup (onboarding checklist)',
    keywords: [
      'onboarding',
      'setup wizard',
      'setup checklist',
      'getting started',
      'finish setup',
      'store setup',
      'first steps',
    ],
    route: '/onboarding',
    steps: [
      'Go to Onboarding (/onboarding) to see the setup checklist and how much of it is done.',
      'Work through the five tasks, each of which links straight to the page it needs: "Set up payments" (/settings/payment-methods), "Customize your online store" (/online-store), "Set up shipping" (/settings/shipping), "Add your first products" (/products), and "Review your tax settings" (/settings/tax-settings).',
    ],
    gotchas:
      'The checklist tracks these five setup tasks only — it is a starting point, not a complete list of everything worth configuring. Each task has its own detailed guide if you need the steps for it.',
  },
  {
    id: 'view_export_reports',
    title: 'View and export a report',
    keywords: [
      'reports',
      'view report',
      'export report',
      'download report',
      'sales report',
      'revenue report',
      'export data',
      'export csv',
    ],
    route: '/reports',
    steps: [
      'Go to Reports (/reports) to see the report catalogue, grouped into Receivables, Payments, Sales, Tax, Inventory and Catalog.',
      'Click the report you want to open it.',
      'Use the filter bar at the top to set the date range and any other filters.',
      'Click the Export button and choose CSV, Excel or PDF.',
    ],
    gotchas:
      'Reports are a plan-gated feature — on a lower plan the page still opens but shows an upgrade prompt instead of data. Exports respect whatever filters you have applied, so set the date range BEFORE exporting or you will get the default period. This is separate from Analytics (/analytics), which is dashboards rather than exportable tabular reports.',
  },
  {
    id: 'connect_custom_domain',
    title: 'Connect a custom domain or change your subdomain',
    keywords: [
      'custom domain',
      'connect domain',
      'domain name',
      'change subdomain',
      'website address',
      'store url',
    ],
    route: '/settings/domains',
    steps: [
      'Go to Settings → Domains (/settings/domains).',
      'Open the domains editor for the store you want to change.',
      'For "Primary domain", choose either "Free subdomain" or "Custom domain".',
      'For a free subdomain, type the name you want (e.g. "mybrand").',
      'For a custom domain, enter a domain you already own (e.g. "yourbrand.com").',
      'Click "Save domains".',
    ],
    gotchas:
      'A custom domain is NOT self-service end-to-end: you enter the domain here, but the team then follows up with the DNS records you need to add at your registrar to point it at your storefront. The domain does not go live until those records are in place. You do not need to buy the domain through this platform — use one you already own.',
  },
  {
    id: 'create_store',
    title: 'Create or switch between stores',
    keywords: [
      'create store',
      'add store',
      'another store',
      'second store',
      'switch store',
      'multiple stores',
    ],
    route: '/settings/stores',
    steps: [
      'Go to Settings → Stores (/settings/stores).',
      'Click "Create store" (or "Create another store" if you already have one) and fill in the details.',
      'To switch which store you are working in, use the store switcher in the admin header — most pages (products, orders, inventory) show data for the active store only.',
    ],
    gotchas:
      'Stores sit under one company account: your business details (/settings/account) and subscription (/billing) are shared across all of them, while catalogue, orders and inventory are per-store. Each store has its own domains (/settings/domains).',
  },
  {
    id: 'contact_form_submissions',
    title: 'Read and reply to contact form submissions',
    keywords: [
      'contact form',
      'contact submissions',
      'customer enquiries',
      'contact messages',
      'website enquiries',
    ],
    route: '/contact-emails',
    steps: [
      "Go to Contact submissions (/contact-emails) to see messages sent through your storefront's contact page.",
      'Click a message to open it.',
      'Use the reply action to respond, or mark it as read/new, or archive it once handled.',
    ],
    gotchas:
      'Replying opens a normal email to the sender in your own email client — the conversation happens in your inbox, not inside the dashboard, so replies are not stored or tracked here. Marking as read/archived only changes the status in this list.',
  },
  {
    id: 'reset_password',
    title: 'Reset or change your password',
    keywords: [
      'reset password',
      'change password',
      'forgot password',
      'new password',
      'lost password',
    ],
    route: '/forgot-password',
    steps: [
      'Sign out, then on the login screen click "Forgot password".',
      'Enter your account email — a reset link is sent to it.',
      'Open the link from that email and set your new password.',
    ],
    gotchas:
      'There is no "change password" field inside the dashboard — resetting through the emailed link is the only way to set a new one, even when you are already signed in. Your profile page (/settings/profile) covers your name and personal details, not your password.',
  },
  {
    id: 'two_factor_authentication',
    title: 'Set up two-factor authentication (2FA)',
    keywords: [
      'two factor authentication',
      '2fa',
      'two step verification',
      'mfa',
      'login security',
    ],
    route: '/settings/access-control',
    steps: [
      'Go to Settings → Team & Access Control (/settings/access-control).',
      'Find the "Two-factor authentication" section.',
      'Turn on "Require 2FA for admins" to make it mandatory for admin accounts, and/or "Allow 2FA for staff" to let staff enable it themselves.',
    ],
    gotchas:
      'These are organisation-wide policies, not a personal switch — they control whether 2FA is required or permitted for a role, and live with team and permission settings rather than on your own profile. Individual users then complete the 2FA challenge at sign-in.',
  },
  {
    id: 'convert_to_lay_buy',
    title: 'Convert an order to lay-buy (goods now, pay later)',
    keywords: [
      'lay buy',
      'laybuy',
      'layaway',
      'pay later',
      'installment order',
      'goods before payment',
    ],
    route: '/sales/orders',
    steps: [
      'Go to Orders (/sales/orders) and open the order.',
      'In the "Actions" panel, click "Convert to Lay-buy".',
      'Confirm with "Yes, convert to lay-buy" — the customer receives their items now and pays later.',
    ],
    gotchas:
      'Only available on Enterprise/custom plans, and only while an order is still a draft or pending payment — once it is paid there is nothing to convert. A lay-buy order can still be fulfilled or cancelled from the same Actions panel.',
  },
  {
    id: 'edit_product',
    title: 'Edit, archive or delete a product',
    keywords: [
      'edit product',
      'update product',
      'change product price',
      'change a product',
      'archive product',
      'delete product',
      'remove product',
      'unpublish product',
    ],
    route: '/products',
    steps: [
      'Go to Products (/products) and click the product you want to change.',
      'Update any field — name, description, pricing, stock, images, categories, SEO — then click "Save changes".',
      'To take a product off your storefront without losing it, set its Status to "Archive" and save.',
      "To remove it permanently, go back to the Products list and use the delete action on that product's row.",
    ],
    gotchas:
      'For a variable product, price and stock live on its variants, not the main edit form — use the Variants page for those. Archiving is the reversible option (hidden from customers, still in your catalogue); deleting is permanent and is only offered to team members whose role grants product delete permission, so the action may not appear for you at all.',
  },
  {
    id: 'fulfill_order',
    title: 'Fulfill an order',
    keywords: [
      'fulfill order',
      'fulfil order',
      'complete order',
      'mark order fulfilled',
      'deduct stock for order',
    ],
    route: '/sales/orders',
    steps: [
      'Go to Orders (/sales/orders) and open the paid order.',
      'In the "Actions" panel, click "Fulfill Order".',
      'Confirm — stock is deducted from inventory and the order is marked as fulfilled.',
    ],
    gotchas:
      'Fulfilling deducts stock, so it cannot be undone by simply re-editing the order. The button only appears once an order is paid (or on lay-buy). On Enterprise/custom plans this same action is replaced by "Request Dispatch", which sends the order to your warehouse to be picked and packed instead of marking it fulfilled directly — see the dispatch guide for that flow.',
  },
  {
    id: 'create_booking_service',
    title: 'Create a bookable service',
    keywords: [
      'booking service',
      'bookable service',
      'add service',
      'new service',
      'offer appointment',
      'set up bookings',
      'booking setup',
    ],
    route: '/bookings/services/new',
    steps: [
      'Go to Bookings → Services (/bookings/services) and click "New service".',
      'Enter a Name (required), and optionally pick a Category, add a Description, list Features (one per line) and upload an Image.',
      'Choose a Pricing type: "Flat price", "Per person", "From (starting price)" or "Custom / Enquire", then set the Price and Currency. Optionally add a price suffix (e.g. "/Onwards") and a required Deposit percentage.',
      'Set the timing: Duration (min), buffers Before/After (min), Min lead time (hrs), Max advance (days) and Max party size.',
      'Toggle "Bookable online" (whether clients can self-book it) and "Active".',
      'Save the service.',
    ],
    gotchas:
      'Price is ignored when Pricing type is "Custom / Enquire" — the field is disabled and clients are asked to enquire instead. "Bookable online" and "Active" are separate: an inactive service is hidden everywhere, while an active-but-not-bookable-online service can only be booked by you from the Schedule. Categories and Add-ons are tabs on the Services page (/bookings/services?tab=categories and ?tab=addons), not separate pages — the old /bookings/categories and /bookings/addons links just redirect there.',
    mobile: {
      steps: [
        'In the app, open the Bookings tab, tap the gear/manage icon, and choose "Services".',
        'Create the service there; Categories, Add-ons and Staff are separate entries in the same manage menu.',
      ],
    },
  },
  {
    id: 'booking_schedule_hours',
    title: 'Set booking working hours, closures and appointments',
    keywords: [
      'booking schedule',
      'working hours',
      'opening hours',
      'closures',
      'appointment calendar',
      'book an appointment',
      'booking location',
    ],
    route: '/bookings/schedule',
    steps: [
      'Go to Bookings → Schedule (/bookings/schedule) to see working hours, closures and appointments on one calendar.',
      'Use "New appointment" to book a client in yourself.',
      'Use the approval toggle in the header to control whether incoming bookings need your manual approval.',
      'Click "Location" to set the address where bookings take place — this is what appears on the calendar invite clients receive.',
    ],
    gotchas:
      'Location is set on its own page (/bookings/location), reached from the button in the Schedule header, because it is configured once and rarely changed.',
    mobile: {
      steps: [
        'The Bookings tab in the app opens the schedule calendar directly.',
        'Management screens (Services, Categories, Add-ons, Staff, Integrations) live behind the gear/manage icon on that screen.',
      ],
    },
  },
  {
    id: 'change_plan_billing',
    title: 'Change, upgrade or cancel your subscription plan',
    keywords: [
      'change plan',
      'upgrade plan',
      'downgrade plan',
      'subscription',
      'cancel subscription',
      'billing',
      'pricing plan',
    ],
    route: '/billing',
    steps: [
      'Go to Billing (/billing) to see your current plan, renewal date and invoices.',
      'Click through to Plans (/billing/plans) to compare the available plans.',
      'Pick the plan you want and follow the checkout prompts to switch.',
    ],
    gotchas:
      'This is your Zuri/platform subscription — completely separate from invoices you send your own customers (/sales/invoices) and from marketing credits (/marketing/credits), which are topped up separately.',
  },
  {
    id: 'buy_marketing_credits',
    title: 'Buy or top up marketing credits',
    keywords: [
      'marketing credits',
      'buy credits',
      'top up credits',
      'sms credits',
      'campaign credits',
    ],
    route: '/marketing/credits',
    steps: [
      'Go to Marketing → Credits (/marketing/credits) to see your current balance.',
      'Choose a top-up amount and complete the payment.',
    ],
    gotchas:
      'Credits pay for sending marketing campaigns (email/SMS) and are NOT the same as your subscription plan on the Billing page (/billing), nor customer store credit. Running out of credits stops campaigns from sending.',
  },
  {
    id: 'view_audit_logs',
    title: 'See who changed something (audit logs)',
    keywords: [
      'audit log',
      'activity log',
      'who changed',
      'history of changes',
      'track changes',
      'staff activity',
    ],
    route: '/settings/audit-logs',
    steps: [
      'Go to Settings → Audit Logs (/settings/audit-logs).',
      'Browse or filter the log to see which team member performed which action, and when.',
    ],
    gotchas: null,
  },
  {
    id: 'business_details',
    title: 'Change business details, store name or logo',
    keywords: [
      'business details',
      'store name',
      'company name',
      'business address',
      'store logo',
      'business profile',
    ],
    route: '/settings/account',
    steps: [
      'Go to Settings → Business Details (/settings/account).',
      'Update your business name, address and other company details, then save.',
    ],
    gotchas:
      'This is your company/business profile. Individual store records (for multi-store setups) are managed at Settings → Stores (/settings/stores), and your own login profile is at Settings → Profile (/settings/profile).',
  },
  {
    id: 'add_product',
    title: 'Add a new product',
    keywords: [
      'add product',
      'create product',
      'new product',
      'list a product',
      'add item to catalogue',
      'upload product',
    ],
    route: '/products/new',
    steps: [
      'Go to Products (/products) and click "Add product".',
      'Under "Basic information", enter a Name (required, at least 2 characters) and an optional Description.',
      'Choose a Status — "Draft" (default, hidden from your storefront) or "Publish" to make it live.',
      'Choose a Product type: "Variable" (the default — for products with options like size or colour) or "Simple" (a single item with one price and stock count).',
      'For a Simple product, fill in the "Simple product details" section: SKU, Regular price, Stock quantity, and optionally Barcode, Sale price, Low stock threshold, and weight/dimensions.',
      'Optionally add Images (up to 9 for Simple, up to 25 for Variable), pick Categories, fill the SEO fields, and set Sales channels (storefront and/or POS — both are on by default).',
      'Click "Create & continue" at the top of the page.',
    ],
    gotchas:
      'Product type defaults to "Variable", NOT "Simple" — and a variable product is only a shell when created. After clicking "Create & continue" you are taken to the Product Variants page to add the actual options, prices and stock; until you add at least one variant there is nothing sellable. A Simple product is complete on creation and returns you to the Products list instead. Price and stock fields belong to the Simple section only — for a variable product you set those per variant in step 2.',
    mobile: {
      steps: [
        'In the app, go to the Products tab and tap the "+" button.',
        'Enter a Product Name (required), pick a Product Type (Variable or Simple) and a Status (Draft or Published), then tap "Create".',
        "You are taken straight to the product's edit screen to add images, pricing, stock and variants.",
      ],
      gotchas:
        "The app's create form only captures name, type and status — everything else (pricing, stock, images, categories, SEO) is filled in on the edit screen it opens afterwards.",
    },
  },
  {
    id: 'cancel_order',
    title: 'Cancel an order that has not been fulfilled (or delete a draft)',
    keywords: [
      'cancel order',
      'cancel a sale',
      'cancel and refund',
      'cancel paid order',
      'void order',
      'delete order',
      'delete draft order',
    ],
    route: '/sales/orders',
    steps: [
      'Open the order from Orders (/sales/orders).',
      'At the top, choose "Cancel & Refund" if it has been paid, or "Cancel Order" if not. When the order has several such actions they sit under "More actions".',
      'Read the confirmation, which says what happens for this order, and confirm with "Yes, cancel & mark as refunded" (paid) or "Yes, cancel order".',
      'A draft order is deleted instead: "Delete Order", then "Yes, delete order".',
    ],
    gotchas:
      'Cancelling a paid order marks it refunded but does not move any money: return it to the customer yourself (bank transfer, cash, or your payment provider). Cancelling releases any reserved or held stock. Cancelling an order that is awaiting dispatch also cancels its dispatch request; to call it back from the warehouse without cancelling, use "Cancel Dispatch Request". A fulfilled order cannot be cancelled: use Refund or Return on it instead.',
  },
  {
    id: 'email_campaign',
    title: 'Start an email marketing campaign',
    keywords: [
      'email campaign',
      'email marketing',
      'send campaign',
      'newsletter',
    ],
    route: '/marketing/campaigns/new',
    steps: [
      'Go to Campaigns (/marketing/campaigns) and click "New Campaign".',
      'Step 1 — Template: pick a starting template.',
      'Step 2 — Content: write the subject line and email body (block builder).',
      'Step 3 — Preview: check how the email will look before sending.',
      'Step 4 — Audience: choose who receives it (e.g. all subscribers, a segment).',
      'Step 5 — Send: send immediately or schedule it.',
    ],
    gotchas:
      'Requires a plan with the emailCampaigns feature — the Campaigns and Credits nav items are locked otherwise.',
    mobile: {
      steps: [
        'In the app, go to the More tab \u2192 Campaigns and tap the "+" button.',
        'Fill in the campaign subject and email content in the builder.',
        'Choose the audience and send or schedule it.',
      ],
    },
  },
  {
    id: 'discount_coupon',
    title: 'Create a discount or coupon code',
    keywords: ['discount', 'coupon', 'promo code', 'discount code'],
    route: '/sales/orders/[orderId]',
    steps: [
      'There is no store-wide discount/coupon code system on this platform.',
      'The only way to discount is manually, per order: open an existing order at /sales/orders/[orderId] and use "Apply Discount" to apply a flat amount or percentage to that one order.',
    ],
    gotchas:
      'This only affects a single order, not a reusable code customers can enter at checkout. Say this plainly if a merchant asks for store-wide coupons — do not describe steps that would imply a coupon system exists.',
    mobile: {
      steps: [
        'There is no store-wide discount/coupon code system on this platform.',
        'The only way to discount is manually per order: in the app, open the order from the Orders tab and use its discount action, or apply a discount at the point of sale in the POS app.',
      ],
    },
  },
  {
    id: 'payment_method_setup',
    title: 'Connect or set up a payment method',
    keywords: [
      'payment method',
      'connect paystack',
      'connect stripe',
      'bank transfer setup',
      'accept payments',
    ],
    route: '/settings/payment-methods',
    steps: [
      'Go to Payment Methods (/settings/payment-methods).',
      'Online tab: for Paystack, Stripe, or Fincra, toggle it on, then click "Settings" and enter its API keys (e.g. Paystack needs a Public Key and Secret Key).',
      'Manual tab: for Bank Transfer, toggle it on and enter Bank Name, Account Name, and Account Number; Cash and POS Terminal just need to be toggled on.',
      'Click "Save" in the settings dialog.',
    ],
    gotchas:
      'Bank Transfer requires the merchant to manually confirm each payment after the customer uploads a receipt — it is not automatic like a card gateway.',
    mobile: {
      steps: [
        'In the app, go to the More tab \u2192 Payment Methods.',
        'Online section: toggle a gateway (e.g. Paystack) on, then tap "Settings" and enter its API keys.',
        'Manual section: toggle Bank Transfer on and enter Bank Name, Account Name, and Account Number; Cash and POS Terminal just need toggling on.',
        'Save in the settings sheet.',
      ],
    },
  },
  {
    id: 'invite_team_member',
    title: 'Invite a team member and set their role/permissions',
    keywords: [
      'invite team member',
      'add staff',
      'add user',
      'roles and permissions',
      'invite user',
    ],
    route: '/settings/invite',
    steps: [
      'Go to Team & Access Control (/settings/access-control) or directly to /settings/invite.',
      "Enter the person's Name and Email.",
      'Either assign an existing role, or switch on "Create new role" and name a new one, then pick its permissions.',
      'Select which stores this person should have access to.',
      'Click "Send invite".',
    ],
    gotchas: null,
    mobile: {
      steps: [
        'In the app, go to the More tab \u2192 Team and tap the invite (person +) button.',
        'Enter their full name and email, and pick a role.',
        'Tap "Send invite" \u2014 they get an email to set up their account.',
      ],
      gotchas:
        'Detailed role/permission editing is on the web dashboard under Team & Access Control \u2014 the app can invite with an existing role but not create new roles.',
    },
  },
  {
    id: 'shipping_zones',
    title: 'Set up shipping zones and rates',
    keywords: [
      'shipping zones',
      'shipping rates',
      'delivery fee',
      'shipping setup',
    ],
    route: '/shipping',
    steps: [
      'Go to Shipping (/shipping), on the "Options" tab.',
      'Click "Add Option".',
      'Name the option (e.g. "Lagos Island"), set the delivery fee, and pick which states it covers — leave states empty for a nationwide catch-all rate.',
      'Optionally narrow to a specific area/LGA if exactly one state is selected.',
      'Save the option — it appears in the shipping options list, where it can be toggled active/inactive or deleted.',
    ],
    gotchas: 'Shipping zone coverage is Nigeria-specific (states/LGAs).',
    mobile: {
      steps: [
        'In the app, go to the More tab \u2192 Shipping and tap the "+" button.',
        'Name the option, set the delivery fee, and pick which states it covers \u2014 leave states empty for a nationwide catch-all rate.',
        'Save \u2014 the option appears in the list, where it can be toggled active or deleted.',
      ],
    },
  },
  {
    id: 'payment_link',
    title: 'Create a payment link',
    keywords: ['payment link', 'pay link', 'send payment link'],
    route: '/sales/payment-links',
    steps: [
      'This feature is not available yet — the Payment Links page currently shows "Coming Soon".',
    ],
    gotchas:
      'Do not describe a working payment-link creation flow — tell the merchant plainly that it is not live yet.',
    mobile: { available: false },
  },
  {
    id: 'loyalty_program_setup',
    title: 'Set up the loyalty/rewards program',
    keywords: ['loyalty program', 'rewards program', 'loyalty points'],
    route: '/loyalty',
    steps: [
      'Go to Loyalty (/loyalty).',
      'Toggle the programme on.',
      'Click "Edit rates" and set: points earned per amount spent, the naira value of one point, and the minimum points required to redeem.',
      'Click "Save rates".',
      'Customers earn points automatically once linked to a paid order; points can be redeemed as a discount when recording a payment on an order.',
    ],
    gotchas:
      'Requires a plan with the loyaltyProgram feature. Points/balances are shared company-wide, not per-store.',
    mobile: {
      steps: [
        'In the app, go to the More tab \u2192 Loyalty.',
        'Toggle the programme on.',
        'Tap "Edit rates" and set: points earned per amount spent, the naira value of one point, and the minimum points to redeem.',
        'Save \u2014 customers then earn points automatically on paid orders, and points can be redeemed at the POS or when recording payment.',
      ],
    },
  },
  {
    id: 'manual_order',
    title: 'Create a manual order (e.g. for a phone or WhatsApp order)',
    keywords: [
      'manual order',
      'phone order',
      'whatsapp order',
      'create order manually',
      'start an order',
      'new order',
      'place an order',
      'add an order',
    ],
    route: '/sales/orders/new',
    steps: [
      'Go to Orders (/sales/orders) and click "Create Manual Order". This opens the New order page (/sales/orders/new).',
      'Optionally pick a customer; their saved address goes on the order.',
      "Pick the sales channel (e.g. Walk-in, WhatsApp, Instagram) and the location the order is fulfilled from. The currency is the store's own.",
      'Click "Add products" to pick products (the stock shown is at that location), then change quantities or prices on each line. "Add custom item" adds a line that isn\'t a product, such as a delivery fee.',
      'Click "Create order". The order is saved with its items and opens on its detail page, where discounts, shipping and payment are handled.',
    ],
    gotchas:
      "Requires at least one inventory location already set up for the store. Choosing a fulfillment model (payment-first vs stock-first) is only available on the Enterprise plan. On a Stock First order every product has to be in stock at the location: if one isn't, nothing is created and the error names the product.",
    mobile: {
      steps: [
        'In the app, go to the Orders tab and tap the "+" button.',
        'Pick the sales channel (e.g. WhatsApp, Instagram, manual), the currency, and the inventory location it is fulfilled from.',
        'Create the order \u2014 this opens the order detail, where items, customer, shipping, and payment are added.',
      ],
    },
  },
  {
    id: 'pickup_location_setup',
    title: 'Set up a customer pickup location',
    keywords: ['pickup location', 'store pickup', 'local pickup'],
    route: '/pickup-locations',
    steps: [
      'Go to Pickup Locations (or the "Pickup" tab under Shipping).',
      'Click "Create" / "Add".',
      'Name the pickup point, choose which inventory location it draws stock from, and enter its address and state.',
      'Toggle it active.',
      'Save.',
    ],
    gotchas:
      'Requires at least one inventory location to already exist for the store (set that up first under Settings > Inventory > Locations).',
    mobile: {
      steps: [
        'In the app, go to the More tab \u2192 Pickup Locations and tap the "+" button.',
        'Name the pickup point, choose which inventory location it draws stock from, and enter its address and state.',
        'Toggle it active and save.',
      ],
    },
  },
  {
    id: 'issue_invoice',
    title: 'Generate or issue an invoice for an order',
    keywords: ['create invoice', 'issue invoice', 'generate invoice'],
    route: '/sales/invoices/[invoiceId]',
    steps: [
      'Invoices are not created from a blank form — they are generated automatically as drafts from orders (e.g. when a manual order is marked "Ready to invoice").',
      'Open the draft invoice at /sales/invoices/[invoiceId].',
      'While it\'s a draft, edit the invoice date, due date, and line items as needed, then click "Save".',
      'Click "Issue invoice", select the bank account to show on the invoice, and confirm.',
      'Once issued, the invoice is locked (dates/line items can no longer be edited); record payments against it from its detail page.',
    ],
    gotchas:
      'Requires a plan with the invoicing feature, and at least one bank account configured under Invoice Settings before an invoice can be issued.',
    mobile: {
      steps: [
        'Invoices are generated automatically as drafts from orders \u2014 there is no blank-form creation.',
        'In the app, go to the Invoices tab and open the draft invoice.',
        'Tap the "\u22ef" menu and choose "Issue Invoice", then confirm.',
        'Once issued it is locked; record payments from the same menu ("Record Payment").',
      ],
    },
  },
  {
    id: 'connect_integration',
    title: 'Connect Google Analytics, Meta Pixel, or another integration',
    keywords: [
      'google analytics',
      'connect integration',
      'meta pixel',
      'facebook pixel',
      'zoho',
    ],
    route: '/settings/integrations',
    steps: [
      'Go to Integrations (/settings/integrations).',
      'For Google Analytics (GA4): toggle it on, click "Settings", and enter the Measurement ID (format G-XXXXXXXXXX, found in GA4 under Admin > Data streams > Web).',
      'For Meta Pixel: toggle it on, click "Settings", and enter the Pixel ID from Meta Events Manager > Data Sources.',
      'Zoho has its own separate connect flow in the same page.',
      'Click "Save".',
    ],
    gotchas:
      'Only Google Analytics, Meta Pixel, and Zoho are supported — there is no generic/custom integration marketplace.',
    mobile: { available: false },
  },
  {
    id: 'add_customer',
    title: 'Add a new customer',
    keywords: [
      'add customer',
      'new customer',
      'create customer',
      'add a client',
    ],
    route: '/customers',
    steps: [
      'Go to Customers (/customers) and click "Create customer".',
      'Enter Email (required).',
      'Optionally add First name, Last name, and Phone.',
      'Optionally check "Marketing opt-in" if they consent to marketing emails.',
      'Click "Create customer".',
    ],
    gotchas:
      'Only email is actually required — name and phone are optional. The customer is created under whichever store is currently active in the store switcher.',
    mobile: {
      steps: [
        'In the app, go to the Customers tab and tap the "+" button.',
        'Enter Email (required); optionally add first name, last name, and phone.',
        'Tap create \u2014 the customer is added under the currently active store.',
      ],
    },
  },
  {
    id: 'bulk_import_customers',
    title: 'Bulk import customers from a spreadsheet',
    keywords: [
      'import customers',
      'bulk upload customers',
      'csv customers',
      'upload customer list',
    ],
    route: '/customers',
    steps: [
      'Go to Customers (/customers) and click "Import".',
      'Upload a CSV or Excel file (a "Download example template" link is provided) — a Shopify customer export is also auto-detected and mapped.',
      'Review the column mapping step and adjust any field that mapped incorrectly (name, email, phone, address, company, note, marketing opt-in).',
      'Click "Upload" to import.',
    ],
    gotchas:
      'No fields are strictly required by the mapping step — anything left "Not mapped" is simply skipped, so double-check the mapping before uploading to avoid blank records.',
    mobile: { available: false },
  },
  {
    id: 'add_inventory_location',
    title: 'Add a new inventory location / warehouse',
    keywords: [
      'add location',
      'new location',
      'inventory location',
      'add warehouse',
      'more locations',
    ],
    route: '/settings/inventory/locations',
    steps: [
      'Go to Locations (/settings/inventory/locations) and click "Create location".',
      'Enter a Name (e.g. "Main Warehouse") — a location code is generated automatically from the name.',
      'Choose a Type: "Warehouse" or "Retail".',
      'Optionally fill in the address (address lines, city, state, postal code, country).',
      'Leave "Location is active" checked, then click "Create Location".',
    ],
    gotchas:
      'Only name and type are required. This is a plain list of stock locations — there is no separate "default/origin" flag here (pickup locations and manual orders pick from this same list when choosing where stock comes from). Every product is listed at a new location straight away at 0, marked "Not stocked", so stock can be added there directly with no transfer first.',
    mobile: {
      steps: [
        'In the app, go to the More tab \u2192 Locations and tap the "+" button.',
        'Enter a Name and choose the Type (Warehouse or Retail); optionally add the address.',
        'Save \u2014 the location appears in the list.',
      ],
    },
  },
  {
    id: 'add_tax_rate',
    title: 'Add or set up a tax rate',
    keywords: ['add tax', 'set up tax', 'tax rate', 'vat', 'tax settings'],
    route: '/settings/tax-settings',
    steps: [
      'Go to Tax Settings (/settings/tax-settings) and click "Add tax".',
      'Enter a Name (e.g. "VAT") and optionally a Code (e.g. "VAT_NG").',
      'Enter the Rate as a percentage (e.g. 7.5).',
      'Toggle "Inclusive tax" if the rate should already be included in the displayed price, rather than added on top.',
      'Toggle "Default tax" if this should auto-apply as the store\'s standard rate.',
      'Click "Create".',
    ],
    gotchas:
      'This is a single flat percentage rate per entry — there is no per-region or per-product-category tax configuration. Only one rate should typically be marked as default at a time.',
    mobile: {
      steps: [
        'In the app, go to the More tab \u2192 Tax Settings and tap the "+" button.',
        'Enter a Name (e.g. "VAT"), optional code, and the Rate as a percentage (e.g. 7.5).',
        'Toggle "Inclusive tax" and/or "Default tax" as needed, then create.',
      ],
    },
  },
  {
    id: 'create_collection',
    title: 'Create a collection',
    keywords: [
      'create collection',
      'new collection',
      'product category',
      'add category',
    ],
    route: '/products/categories/new?tab=collections',
    steps: [
      'Go to Collections (/collections) and click "New collection".',
      'Enter a Name (required) and optional Description.',
      'Optionally fill SEO meta title/description.',
      'Leave "Active" toggled on (or off to hide it).',
      'Optionally pick a Parent collection to nest it under, and upload a category image.',
      'Click "Create" at the top of the page.',
    ],
    gotchas:
      'Collections are not plan-gated (unlike bundles, barcodes, and reviews) — available on every plan.',
    mobile: {
      steps: [
        'In the app, go to the Products tab and switch to the "Collections" tab.',
        'Tap the "+" button, enter a Name and optional description, and create.',
      ],
    },
  },
  {
    id: 'create_bundle',
    title: 'Create a product bundle',
    keywords: [
      'create bundle',
      'product bundle',
      'bundle products',
      'combo product',
    ],
    route: '/products/bundles/new',
    steps: [
      'Go to Bundles (/products/bundles) and click to create a new bundle.',
      'Enter a Name and set the "Bundle discount (%)" — the bundle price is the sum of the chosen component prices minus this discount, not a fixed price.',
      'Click "Add" to open the product picker and add component products with quantities — at least 2 components are required.',
      'Optionally set categories and marketing/detail text.',
      'Click "Create bundle".',
    ],
    gotchas:
      'Requires a plan with the bundles feature. At least 2 components must be added or the form blocks submission with "A bundle needs at least 2 components."',
    mobile: {
      steps: [
        'In the app, go to the More tab \u2192 Bundles and create a new bundle.',
        'Enter a Name and the bundle discount (%) \u2014 the price is the sum of components minus this discount.',
        'Add at least 2 component products with quantities, then create the bundle.',
      ],
    },
  },
  {
    id: 'generate_barcodes',
    title: 'Generate and print barcodes',
    keywords: [
      'generate barcodes',
      'print barcodes',
      'print labels',
      'barcode labels',
    ],
    route: '/barcodes',
    steps: [
      'Go to Barcodes (/barcodes).',
      'Click "Generate Missing Barcodes" to create barcodes only for variants that don\'t have one yet, or "Regenerate All" to overwrite every existing barcode (this shows a warning first, since old printed labels will stop scanning).',
      'Once a run finishes, click "Print Labels" (or "Print labels for this run") to open a PDF of the labels for that run.',
    ],
    gotchas:
      'This operates store-wide on all variants at once — there is no picking individual products first. "Print Labels" only works after a generate/regenerate run has completed in that session. Requires a plan with the barcodes feature.',
    mobile: {
      steps: [
        'In the app, go to the More tab \u2192 Barcodes.',
        'Tap "Generate Missing Barcodes" (or "Regenerate All" to overwrite everything \u2014 old printed labels stop scanning).',
        'When the run finishes, tap "Print Labels" to open the label PDF for printing or sharing.',
      ],
    },
  },
  {
    id: 'moderate_review',
    title: 'Moderate or edit a product review',
    keywords: [
      'moderate review',
      'approve review',
      'edit review',
      'reply to review',
    ],
    route: '/reviews',
    steps: [
      'Go to Reviews (/reviews) — use the Pending / Approved / All filter chips to find the review.',
      'Click "Moderate" on the review\'s row.',
      'Toggle "Approved" on or off, adjust the star Rating if needed, and edit the review text directly if it needs redaction.',
      'Optionally add an internal "Moderation note" (only visible to staff, not the customer).',
      'Click "Save".',
    ],
    gotchas:
      'There is no way to publicly reply to a review or mark it "featured" — moderation is limited to approve/reject, editing the rating/text, and an internal note. Requires a plan with the productReviews feature.',
    mobile: {
      steps: [
        'In the app, go to the More tab \u2192 Reviews and use the Pending / Approved / All chips to find the review.',
        'Tap the review to open moderation.',
        'Toggle Approved, adjust the rating or text if needed, optionally add an internal note, and save.',
      ],
    },
  },
  {
    id: 'convert_quote_to_order',
    title: 'Respond to or convert a customer quote (RFQ) into an order',
    keywords: [
      'convert quote',
      'quote to order',
      'rfq',
      'respond to quote',
      'quote request',
    ],
    route: '/sales/rfqs/[quoteId]',
    steps: [
      'Go to Quotes (/sales/rfqs) and open the quote.',
      'Click "Add Item" to price the quote by attaching the products/variants and quantities the customer asked about.',
      'Optionally update its status (New / In progress / Converted / Archived).',
      'Click "Create Order" to open the conversion modal: choose the channel, currency, fulfillment model, and origin inventory location, and optionally check "Ready to invoice".',
      "Submit — this creates a draft order with the quote's items and redirects to the new order.",
    ],
    gotchas:
      'Requires a plan with the quotes feature. There is no built-in email/reply feature for quotes — pricing communication happens purely through the line items you add, not a message back to the customer. "Create Order" is disabled once a quote is archived.',
    mobile: {
      steps: [
        'In the app, open Quotes (home screen quick action) and tap the quote.',
        'Add items to price it, then tap the "Tap to convert this quote into an order" bar.',
        'Choose channel, currency, and origin location in the convert sheet and submit \u2014 a draft order is created from the quote.',
      ],
    },
  },
  {
    id: 'recover_abandoned_cart',
    title: 'Follow up on or recover an abandoned cart',
    keywords: [
      'abandoned cart',
      'recover cart',
      'cart recovery',
      'send reminder',
    ],
    route: '/sales/abandoned-carts',
    steps: [
      'Recovery emails already send automatically 1 hour after a cart is abandoned — no action is needed for that.',
      'To follow up manually, go to Abandoned Carts (/sales/abandoned-carts) and click into a cart.',
      'If the cart has a customer email, click "Send recovery email" (or "Resend recovery email" if one already went out).',
    ],
    gotchas:
      'Guest carts with no captured email cannot receive a recovery email at all — the button is replaced with a message explaining this. There is no bulk "recover all" action.',
    mobile: {
      steps: [
        'Recovery emails already send automatically 1 hour after a cart is abandoned.',
        'To follow up manually in the app: More tab \u2192 Abandoned Carts, tap the cart, then tap "Send recovery email" (or "Resend").',
      ],
    },
  },
  {
    id: 'adjust_stock',
    title: 'Adjust or correct stock quantity',
    keywords: [
      'adjust stock',
      'stock movement',
      'correct inventory',
      'change stock quantity',
      'update stock',
      'change inventory',
      'edit inventory',
      'inventory',
      'stock level',
    ],
    route: '/inventory',
    steps: [
      'Go to Inventory Overview (/inventory), find the product/variant at the location you want to adjust, and click "Adjust".',
      'Enter a "Delta" — a positive number to add stock, a negative number to reduce it.',
      'Optionally add a note explaining the reason.',
      'Click "Apply".',
      'The resulting change appears on Stock Movements (/inventory/movements) under the "Adjustments" filter — that page is read-only, view-only.',
    ],
    gotchas:
      'Adjustments can only be made from the Inventory Overview table, not from the Movements page itself. There is no structured "reason" dropdown, just a free-text note.',
    mobile: {
      steps: [
        'In the app, go to the More tab \u2192 Overview (under Inventory), find the variant at the right location, and tap "Adjust".',
        'Enter a delta \u2014 positive to add stock, negative to reduce \u2014 with an optional note, and apply.',
        'The change shows on More \u2192 Stock Movements (view-only).',
      ],
    },
  },
  {
    id: 'transfer_stock',
    title: 'Transfer stock between locations',
    keywords: [
      'transfer stock',
      'move stock',
      'stock transfer',
      'transfer inventory',
    ],
    route: '/inventory/transfers',
    steps: [
      'Go to Inventory Overview (/inventory), select the location stock is coming from, and click "Transfer".',
      'Choose the destination location, optionally add a reference/notes, then add the variants and quantities to move.',
      'Click "Create transfer" — this only creates the transfer record, it does not move stock yet.',
      'On Transfers (/inventory/transfers), open the transfer and use "Update status": choosing "In transit" does not move stock, but choosing "Completed" does — that is the step that actually deducts stock from the source and adds it to the destination.',
      'While still "Pending", items/quantities can still be edited via "Edit items" before completing.',
    ],
    gotchas:
      'Requires a plan with the multiLocation feature. Stock genuinely only moves when the transfer is marked "Completed" — creating it or marking "In transit" has no stock effect.',
    mobile: {
      steps: [
        'In the app, go to the More tab \u2192 Transfers and tap the "+" button.',
        'Choose source and destination locations and add the variants and quantities, then create the transfer.',
        'Open the transfer and use "Update status" \u2014 stock only actually moves when it is marked "Completed".',
      ],
    },
  },
  {
    id: 'confirm_dispatch',
    title: 'Dispatch/ship an order',
    keywords: [
      'dispatch order',
      'ship order',
      'pack order',
      'confirm dispatch',
    ],
    route: '/inventory/dispatches',
    steps: [
      'Dispatches appear automatically on Dispatches (/inventory/dispatches) once an order is ready to ship — there is no manual "create dispatch" step.',
      'Find the pending dispatch for the order and click "Confirm Dispatch".',
      'Confirm — this deducts stock from the origin location and marks the order as dispatched.',
    ],
    gotchas:
      "Requires a plan with the dispatch feature. Confirming is irreversible. If there is not enough stock at the origin location, confirmation is blocked until that's resolved.",
    mobile: {
      steps: [
        'Dispatches appear automatically in the app under More tab \u2192 Dispatches once an order is ready to ship.',
        'Find the pending dispatch and confirm it \u2014 this deducts stock from the origin location and marks the order dispatched.',
      ],
    },
  },
  {
    id: 'write_blog_post',
    title: 'Write and publish a blog post',
    keywords: ['blog post', 'write blog', 'publish blog', 'new blog post'],
    route: '/content/blog/new',
    steps: [
      'Go to Blog Posts (/content/blog) and create a new post.',
      'Enter a Title (the URL slug generates from this automatically) and write the body in the content editor.',
      'Fill in SEO title/description and a focus keyword if you want SEO scoring feedback.',
      'Set Status to "Draft" or "Publish", and optionally toggle "Featured".',
      'Optionally add an excerpt, a cover image, and link related products.',
      'Click "Create post".',
    ],
    gotchas:
      'The slug is auto-generated from the title and cannot be typed manually when creating a post. Title needs at least 3 characters and the content field cannot be empty.',
    mobile: {
      steps: [
        'In the app, go to the More tab \u2192 Blogpost and tap the "+" button.',
        'Enter a Title and write the content; optionally add SEO fields, an excerpt, and a cover image.',
        'Set the status (Draft or Publish) and create the post.',
      ],
    },
  },
  {
    id: 'upload_media_file',
    title: 'Upload a file to the media library',
    keywords: ['upload file', 'media library', 'upload image', 'files page'],
    route: '/content/files',
    steps: [
      'Go to Files (/content/files) and click "Upload".',
      'Drag and drop an image, or click to browse (one image at a time).',
      'Adjust the auto-filled file name if needed.',
      'Click "Upload".',
    ],
    gotchas:
      'This page only accepts single-image uploads with no folder/tag organization exposed to the merchant — everything uploaded here is grouped the same way internally.',
    mobile: {
      steps: [
        'In the app, go to the More tab \u2192 Files and tap the upload button.',
        'Pick an image from the device, adjust the name if needed, and upload.',
      ],
    },
  },
  {
    id: 'invoice_template_branding',
    title: 'Customize the invoice template and branding',
    keywords: [
      'invoice template',
      'invoice branding',
      'invoice logo',
      'customize invoice',
    ],
    route: '/settings/invoice-template',
    steps: [
      'Go to Invoice Template (/settings/invoice-template).',
      'On the "Template" tab, pick which invoice layout to use — the live preview updates as you select.',
      'On the "Branding" tab, fill in supplier name, billing email, address, phone, tax ID, and bank details, then click "Save changes".',
      'Upload a logo separately using the logo uploader below the branding form, then click "Save logo".',
    ],
    gotchas:
      "There is no color-picker or custom brand color field currently exposed in the UI, even though the schema has room for one. Picking a template and saving branding are two separate actions — selecting a template doesn't save by itself.",
    mobile: { available: false },
  },
  {
    id: 'customize_online_store',
    title: 'Customize the online storefront (theme, homepage, header, footer)',
    keywords: [
      'customize storefront',
      'online store theme',
      'storefront design',
      'edit homepage',
    ],
    route: '/customiser',
    steps: [
      'Go to Online Store (/online-store) and open the active theme to reach the Customiser (/customiser).',
      'Use the left sidebar to pick a section to edit: Appearance, Header, Homepage, Footer, SEO, Advanced, and (if enabled) About/Contact.',
      'Edit the section in the live preview pane — changes autosave as a draft as you go.',
      'When ready, click "Publish" and confirm to make the draft changes go live on the actual storefront.',
    ],
    gotchas:
      'Only one theme is currently available to choose (others are marked "Coming soon"). Autosaving only updates the draft — nothing is live for customers until "Publish" is explicitly confirmed. There is no domain-management UI here.',
    mobile: {
      steps: [
        'In the app, go to the More tab \u2192 "Edit Website" to change the announcement bar, homepage hero (photo, headline, button), homepage section order, brand colour, footer text, and SEO.',
        'Edits save as a draft \u2014 tap "Publish" to make them live on the storefront.',
        'Theme selection is under More tab \u2192 Themes; deeper layout editing (adding sections, header/nav) is on the web dashboard customiser.',
      ],
      gotchas:
        'The app edits content and section arrangement \u2014 adding new section types is web-only.',
    },
  },
  {
    id: 'store_credit_add',
    title: 'Give a customer store credit',
    keywords: [
      'store credit',
      'add credit',
      'customer credit',
      'credit balance',
      'overpaid',
      'paid too much',
      'keep as credit',
      'adjust credit',
    ],
    route: '/customers',
    steps: [
      'Go to Customers (/customers) and open the customer.',
      'In the summary card at the top, click the amount beside "Store credit". The Store credit window shows their balance and every change behind it.',
      'Click "Adjust credit". Under "Change" choose "Add credit" (or "Take away credit"), enter the amount and a reason.',
      'If the customer actually paid this money and it was never recorded (for example they overpaid before store credit existed), tick "The customer paid this money" and fill in "Paid by", "Received on" and, if you have one, a reference.',
      'Click "Add credit".',
    ],
    gotchas:
      'Only owners and managers see "Adjust credit". Ticking "The customer paid this money" also records the payment, so it shows in your cash reports; leave it unticked for goodwill or a correction. The customer gets an email saying how much was added and their new balance; the reason you type stays internal. Store credit belongs to one store: a customer of another store has their own balance.',
    mobile: { available: false },
  },
  {
    id: 'store_credit_keep_difference',
    title: 'Keep money as store credit when an item is dropped or returned',
    keywords: [
      'store credit',
      'dropped item',
      'remove item paid order',
      'customer changed mind',
      'no refund',
      'return as credit',
      'keep difference',
      'credit instead of refund',
    ],
    route: '/sales/orders',
    steps: [
      'Paid order, item not yet delivered: open the order (/sales/orders), and in Items press the bin (or the minus) on the item. Confirm "Keep as store credit": the item comes off, the order total drops and the difference goes on the customer\'s store credit.',
      'Part-paid (lay-buy) order: if removing an item, lowering a quantity or adding a discount would take the order below what has been paid, you are asked whether to keep the difference as store credit. Choose "Keep as store credit" to go ahead; the order is then paid in full.',
      'Already delivered: start a return from the order, then on Process return set the item\'s resolution to "Store credit" instead of "Refund".',
      'Customer paid more than was owed: on "Record Payment", type the full amount received, then tick "Keep ₦X as the customer\'s store credit".',
    ],
    gotchas:
      'The order needs a customer: credit is kept for them. No money is paid back in any of these; the order\'s Payments card shows what was "Kept as store credit". The customer gets an email with the amount and their balance.',
    mobile: { available: false },
  },
  {
    id: 'store_credit_spend',
    title: 'Let a customer pay with their store credit',
    keywords: [
      'pay with store credit',
      'use store credit',
      'spend credit',
      'redeem credit',
      'store credit payment',
    ],
    route: '/sales/transaction',
    steps: [
      'At the till (Point of Sale, /sales/transaction): pick the customer for the sale, press pay, and in the payment window tick "Use store credit". The credit pays what it can and the rest is taken by Cash, Card or Transfer.',
      'On an order or invoice: click "Record Payment" and choose "Store credit (₦X available)" as the method. The amount fills in with what the credit can pay; record the rest with another method.',
    ],
    gotchas:
      'Store credit only shows when the sale or order has a customer who holds some. It can never pay more than is owed. The receipt for the rest of the payment shows the part "Paid with store credit".',
    mobile: { available: false },
  },
  // ── Orders: refunds and returns ─────────────────────────────────────
  // Verified 2026-11-17 against admin src/features/orders (order-actions-
  // card, start-return-sheet, process-return-client, order-returns-card).
  {
    id: 'refund_or_return_order',
    title:
      'Refund an order, or take items back (returns and exchanges), including till sales',
    keywords: [
      'refund',
      'refund order',
      'refund customer',
      'refund a payment',
      'refund till sale',
      'refund pos sale',
      'partial refund',
      'return',
      'returns',
      'return item',
      'customer returned',
      'exchange',
      'swap item',
      'restock returned item',
      'return money',
    ],
    route: '/sales/orders',
    steps: [
      'Open the order from Orders (/sales/orders). Refund and Return sit at the top of a fulfilled order; a till sale is fulfilled as soon as it is paid.',
      'Everything is coming back and you need no line-by-line detail: press Refund and confirm "Yes, refund the whole order". The order is marked refunded and every item goes back into stock at the location it left from.',
      'Only some items, or an exchange: press Return. In "Start a return" tick the items and quantities coming back, add a reason if you like, and press "Start return".',
      'Once the items are back and checked, press Process on the return in the order\'s Returns card. For each line choose what happened to the item (Restock, with the location to restock to, Missing, Discard or Other) and what the customer gets (Refund, Store credit, Exchange or No payout; for Exchange pick the replacement item). Press "Confirm & process".',
    ],
    gotchas:
      'Neither Refund nor Return moves money: pay the customer back yourself (cash from the till, a bank transfer or your payment provider), or choose Store credit so they spend it next time. Refund only works on a whole fulfilled order; once part of an order has been refunded, use Return for the rest. One return can be open at a time, and you need the refund permission. An order that has not been fulfilled yet is cancelled instead. The POS app can refund a whole till sale from its Orders screen.',
    mobile: { available: false },
  },

  // ── Point of Sale: the web till (/sales/transaction) ────────────────
  // Verified 2026-11-17 against admin src/features/pos (sales-transaction-
  // client, complete-order-modal, sale-complete-modal, till-settings-
  // modal, parked-sales-menu) and the shared item, price, discount and
  // shipping modals. The Expo app has no till, hence mobile.available.
  {
    id: 'pos_how_it_works',
    title: 'How the till (Point of Sale) works, start to finish',
    keywords: [
      'pos',
      'point of sale',
      'till',
      'how does the pos work',
      'how the till works',
      'sell in store',
      'sell in person',
      'walk-in sale',
      'counter sale',
      'cashier',
      'ring up a sale',
      'in-store sale',
      'make a sale',
    ],
    route: '/sales/transaction',
    steps: [
      'Open Point of Sale (/sales/transaction) from the sidebar. The sidebar narrows to icons to give the till room; "Show full menu" at its foot brings the full menu back.',
      'Set the till up once with the ≡ button at the top left (Till settings): the location you sell from, whether tax is added and, on Enterprise, the order type.',
      'Add items: tap a product tile, narrow the grid with the category chips, or type or scan a barcode, name or SKU into "Scan a barcode, or search products and SKU". An exact barcode or SKU match goes straight into the cart. The first tile, "Add Custom Item", sells something that is not in your catalogue.',
      'Check the cart on the right: − and + change the quantity, the pencil changes the price for this sale and the bin removes the line. "Add Customer" puts a customer on the sale; without one it is a walk-in sale.',
      'Add a discount or a shipping fee with the Discount and Shipping buttons under the cart if you need them.',
      'Press "Complete Order", pick Cash, Card or Transfer (tick "Use store credit" first if the customer has some) and press "Confirm Payment of ₦…". The Sale Complete window shows the order and receipt numbers and has "Print receipt".',
      'To serve someone else mid-sale, press Hold: the cart is parked and comes back from "Parked Sales".',
    ],
    gotchas:
      "Every till sale becomes an order in Orders (/sales/orders), shown as Walk-in, and its payment appears in Payments (/sales/payments-received). The stock comes off the till's location, and items out of stock there are greyed out (except on Payment First). The till needs a plan that includes Point of Sale. There is also the SalesCenta POS app for tablets, which keeps selling when the internet drops.",
    mobile: {
      available: false,
      gotchas:
        'This app has no till. Sell at the counter from Point of Sale on the web admin (/sales/transaction), or with the SalesCenta POS app on a tablet.',
    },
  },
  {
    id: 'pos_add_items',
    title:
      'Add items at the till: tap, search, scan a barcode, or a custom item',
    keywords: [
      'scan barcode',
      'barcode scanner',
      'scan at till',
      'search product at till',
      'add item to sale',
      'add to cart',
      'custom item',
      'item not in catalogue',
      'sell something not listed',
      'pos search',
    ],
    route: '/sales/transaction',
    steps: [
      'In Point of Sale (/sales/transaction), tap a product tile to add one to the cart; tap it again to add another.',
      'Narrow the grid with the category chips across the top ("All Product" shows everything).',
      'Or type into "Scan a barcode, or search products and SKU". With a USB or Bluetooth barcode scanner, just scan: an exact barcode or SKU match goes straight into the cart. If more than one product has that code, the till asks you to pick one.',
      'For something that is not in your catalogue, tap "Add Custom Item" (the first tile), enter the Item name, Price and Quantity, and press "Add to order".',
    ],
    gotchas:
      'A tile is greyed out when that item is out of stock at the till\'s location (Payment First on Enterprise lets you add it anyway). If a code matches nothing you see "No product has the code …": check the code on the product, or print labels from Barcodes (/barcodes). Custom items are not stock-tracked.',
    mobile: { available: false },
  },
  {
    id: 'pos_edit_cart',
    title: 'Change a quantity or price, or remove an item, in the till cart',
    keywords: [
      'change price at till',
      'edit price',
      'override price',
      'change quantity',
      'remove item from cart',
      'clear cart',
      'till cart',
      'review order',
    ],
    route: '/sales/transaction',
    steps: [
      'In the cart on the right of Point of Sale (/sales/transaction), use − and + on a line to change its quantity.',
      'To sell at a different price, press the pencil on the line. "Edit Item Price" shows the original price; enter the new one and save. It applies to this sale only.',
      'Press the bin on a line to remove it.',
      'To start again, press Clear above the cart and confirm "Clear the cart?".',
      'With more than five lines in the cart, a Review button appears beside "Complete Order" to check everything in one list before taking payment.',
    ],
    gotchas:
      "A price change here never changes the product's price in your catalogue. Custom items have no pencil: remove and add them again to change the price.",
    mobile: { available: false },
  },
  {
    id: 'pos_customer',
    title: 'Add a customer to a till sale',
    keywords: [
      'add customer to sale',
      'customer at till',
      'walk-in customer',
      'new customer at till',
      'attach customer pos',
      'select customer pos',
    ],
    route: '/sales/transaction',
    steps: [
      'In Point of Sale (/sales/transaction), press "Add Customer" above the cart.',
      'Type in "Type or Select Customer" to search your customers, then pick one.',
      'Someone new? The "New Customer" link opens the new customer form (/customers/new) in a new tab. Save them there, come back to the till and search for them.',
    ],
    gotchas:
      'A customer is optional: without one the sale is a walk-in. You need one for store credit (the "Use store credit" tick only shows for a customer who has some) and for the sale to show in their history. You can change the customer on the finished order later, from its page.',
    mobile: { available: false },
  },
  {
    id: 'pos_discount_shipping',
    title: 'Give a discount or add a shipping fee at the till',
    keywords: [
      'discount at till',
      'pos discount',
      'percentage off',
      'money off sale',
      'shipping fee at till',
      'delivery fee pos',
      'add delivery charge',
    ],
    route: '/sales/transaction',
    steps: [
      'In Point of Sale (/sales/transaction), press Discount under the cart.',
      'In "Apply Discount" choose the Discount type, Percentage or Amount, enter the value and apply it. It shows as its own line under the Subtotal; the × beside it removes it.',
      'For delivery, press Shipping, enter the fee in "Edit Shipping Fee" and save. The × beside the Shipping line removes it.',
    ],
    gotchas:
      'A percentage is worked out on the subtotal when you add it and kept as an amount, so add the discount last: items added afterwards do not raise it. You can add more than one discount. Coupon codes and loyalty points are not taken on the web till (the POS app can redeem loyalty points).',
    mobile: { available: false },
  },
  {
    id: 'pos_take_payment',
    title:
      'Take payment and finish a till sale (cash, card, transfer or store credit)',
    keywords: [
      'take payment',
      'complete sale',
      'complete order pos',
      'checkout at till',
      'pay at till',
      'cash payment',
      'card payment',
      'pos machine',
      'transfer payment',
      'confirm payment',
    ],
    route: '/sales/transaction',
    steps: [
      'With the cart ready in Point of Sale (/sales/transaction), press "Complete Order".',
      'The window shows the Amount to pay. If the customer has store credit, tick "Use store credit": it pays what it can and you choose how they pay the rest.',
      'Pick the Payment method: Cash, Card (your own card machine) or Transfer.',
      'Press "Confirm Payment of ₦…". The Sale Complete window shows the amount paid, the order number, the receipt number and "Print receipt". Press Done for the next sale.',
    ],
    gotchas:
      'The web till takes the whole amount by one method (plus any store credit) and does not work out change. To take a deposit and leave a balance, use Payment First (Enterprise) or a manual order. Card records a payment made on your own card machine; the till does not charge cards itself. The payment shows in Payments (/sales/payments-received).',
    mobile: { available: false },
  },
  {
    id: 'pos_payment_first',
    title:
      'Payment First at the till: send to an invoice, take a deposit, hold stock (Enterprise)',
    keywords: [
      'payment first',
      'stock first',
      'order type',
      'deposit at till',
      'pay later at till',
      'send to invoice',
      'hold stock for customer',
      'reserve stock',
      'part payment pos',
    ],
    route: '/sales/transaction',
    steps: [
      'Open Till settings (the ≡ button at the top left of /sales/transaction), set Order type to Payment First and press Done. This browser remembers it for the store.',
      'Build the cart as usual and press "Confirm Order".',
      'Choose "Take payment" to take money now: enter the "Amount paid now" (all of it or a deposit; anything less shows the balance left on the invoice), pick Cash, Card or Transfer, and tick "Use store credit" if wanted. Or choose "Pay later": the order goes to its invoice unpaid.',
      'Tick "Hold stock at <location>" to keep the items aside so they cannot be sold to anyone else before dispatch.',
      'Press "Take ₦… and confirm" (or "Confirm order" when nothing is paid). With money taken, the Order Confirmed window shows the receipt, the balance due, whether stock is Held, and "Open invoice". With nothing taken you go straight to the invoice.',
    ],
    gotchas:
      'Order type is on Enterprise only; every other plan is always Stock First (paid in full, goods handed over). On Payment First, items with no stock can still be added, since stock is checked at dispatch. Collect the balance later with "Record Payment" on the invoice (/sales/invoices). If the hold fails, or some items are short at the location, the till says so.',
    mobile: { available: false },
  },
  {
    id: 'pos_hold_sale',
    title: 'Hold (park) a till sale and pick it up later',
    keywords: [
      'hold sale',
      'park sale',
      'parked sales',
      'pause sale',
      'resume sale',
      'save cart for later',
      'suspend sale',
      'held sale',
      'discard parked sale',
    ],
    route: '/sales/transaction',
    steps: [
      'In Point of Sale (/sales/transaction), press Hold above the cart. The cart is saved and cleared: "Sale held. Pick it up again from Parked Sales."',
      'Serve the next customer as normal.',
      'To go back to it, press "Parked Sales (n)" at the top and pick the sale. Each shows the customer (or Walk-in), how many items, when it was parked and the total.',
      'If the cart already has items you are asked "Replace the sale in the cart?" first; hold that one too if you need it.',
      'To throw a parked sale away, press the bin beside it and confirm "Discard this parked sale?".',
    ],
    gotchas:
      'Up to 20 sales can be parked at once. They are kept in this browser, for this store and location: another computer, the POS app or another location will not see them. Parking a sale does not reserve its stock.',
    mobile: { available: false },
  },
  {
    id: 'pos_till_settings',
    title: 'Till settings: location, tax and order type',
    keywords: [
      'till settings',
      'pos settings',
      'till location',
      'change till location',
      'sell from another location',
      'tax at till',
      'vat at till',
      'turn off tax pos',
    ],
    route: '/sales/transaction',
    steps: [
      'In Point of Sale (/sales/transaction), press the ≡ button at the top left to open Till settings.',
      'Location: pick the shop you are selling from. It only shows when you work at more than one; changing it also changes where you are working across the admin.',
      'Tax: "Apply <tax> (<rate>%)" adds your store\'s tax on top of prices; "No tax" sells without it. If it says "No tax set up", add a tax in Tax Settings (/settings/tax-settings) first.',
      'Order type (Enterprise only): Stock First or Payment First.',
      'Press Done.',
    ],
    gotchas:
      'The till only lists shops (store or retail locations); a store with no shop sells from its warehouse instead. "You don\'t work at a location in this store" means you are not assigned to one: ask an owner or admin to add you in Team & Access Control (/settings/access-control). Tax and order type are remembered per browser for each store. Switching location empties the cart and shows that location\'s parked sales.',
    mobile: { available: false },
  },
  {
    id: 'pos_receipt',
    title: 'Print, reprint or email a receipt for a sale',
    keywords: [
      'print receipt',
      'reprint receipt',
      'receipt',
      'till receipt',
      'pos receipt',
      'email receipt',
      'send receipt',
      'receipt number',
    ],
    route: '/sales/payments-received',
    steps: [
      'Right after a till sale, press "Print receipt" in the Sale Complete window. It opens the receipt to print or save.',
      'Later: open the order from Orders (/sales/orders) and press the receipt button beside the payment in its Payments card ("Print receipt").',
      'Or find the payment in Payments (/sales/payments-received), where each payment can print its receipt or email it to the customer.',
    ],
    gotchas:
      'A receipt belongs to a payment, so a sale with nothing paid yet (Payment First with Pay later) has an invoice instead. On the POS app, the sale\'s result screen has "Open receipt" and, when the customer has an email address, "Email receipt".',
  },
  {
    id: 'pos_find_till_sales',
    title: 'Find till sales and see what the till took today',
    keywords: [
      'till sales',
      'pos sales',
      'today sales at till',
      'end of day',
      'till takings',
      'cash up',
      'daily sales pos',
      'walk-in orders',
      'find a till sale',
    ],
    route: '/sales/orders',
    steps: [
      'Open Orders (/sales/orders) and set the channel filter ("All channels") to Walk-in to list till sales. Open one to see its items, payments and receipt.',
      "For the money taken, open Payments (/sales/payments-received) and look at the day's payments and their methods.",
      "On the POS app, the Orders screen shows today's Total Sales, the split by payment method and a search to find any order.",
    ],
    gotchas:
      "Walk-in covers till sales and manual orders marked Walk-in. I can also pull today's sales by channel or the latest payments for you.",
  },

  // ── The SalesCenta POS app (tablets) ────────────────────────────────
  // Verified 2026-11-17 against mobile/pos on feat/pos-offline-mode, the
  // branch its builds ship from. Answers for any channel: it's a separate
  // app, so there's no Expo-app variant.
  {
    id: 'pos_app_sign_in',
    title: 'Get started with the SalesCenta POS app (sign in and set up)',
    keywords: [
      'pos app',
      'download pos app',
      'install pos',
      'tablet pos',
      'ipad pos',
      'android pos',
      'sign in pos app',
      'log in to pos',
      'pos login',
    ],
    route: '/sales/transaction',
    steps: [
      'Install the SalesCenta POS app on the tablet (iPad or Android tablet).',
      'Open it, press "Sign in" and enter your Email Address and Password (the same as for the admin). Tick "Keep me logged in" to stay signed in.',
      'Open Settings and check the Store (when you have more than one), the Fulfilment Location you sell from, Tax and, on Enterprise, the Order Type.',
      'Go to Sell and start ringing up sales.',
    ],
    gotchas:
      'The app needs a plan that includes Point of Sale; otherwise it says "Point of Sale isn\'t available for this account." An account with two-factor authentication turned on cannot sign in to the POS app (it says to log in from the admin instead): that account can use the web till (/sales/transaction). The app is made for tablets in landscape.',
  },
  {
    id: 'pos_app_sell',
    title: 'Make a sale on the POS app',
    keywords: [
      'pos app sale',
      'sell on pos app',
      'pos app checkout',
      'tablet till',
      'complete sale pos app',
      'cash change',
      'change due',
      'pos app discount',
      'redeem loyalty points at till',
      'pos app customer',
    ],
    route: '/sales/transaction',
    steps: [
      'On Sell, tap products to add them (the chips narrow by category). "Search products..." finds by name, SKU or barcode; "Add Custom Item" sells something not in your catalogue (Item name and Price).',
      'In the cart, − and + change quantities and each line can be removed. "Add Customer" lets you search by name, email or phone, or "Add new customer" (First name, Last name, Phone, Email).',
      'Add a Discount (Amount or Percentage; on the Loyalty tab a customer with points can "Redeem Points") or Shipping if needed.',
      'Press "Complete Sale — ₦…" and choose Cash, POS Machine or Transfer. For cash, type the cash received or tap a quick amount and the change shows. Add a note if you like, then complete the sale.',
      'The "Sale complete" screen shows how it was paid, the change, and the order and receipt numbers. "Open receipt" opens it to print or share; "Email receipt" sends it when the customer has an email. Press "New sale" for the next one.',
    ],
    gotchas:
      'If items are short at the fulfilment location, the button reads "⚠ Stock issue"; tap it to see which. The app has no camera scanner: type the barcode into search. On Payment First (Enterprise) the button reads "Send to Invoice — ₦…" and the sale goes to an invoice to be paid later. One discount per sale: a new one replaces the old.',
  },
  {
    id: 'pos_app_hold_sale',
    title: 'Hold a sale on the POS app and resume it',
    keywords: [
      'hold sale pos app',
      'park sale app',
      'parked sales app',
      'held sales',
      'resume sale app',
    ],
    route: '/sales/transaction',
    steps: [
      'With items in the cart on Sell, press Hold. The sale goes to Parked Sales and the cart clears.',
      'To pick it up, open Parked Sales (its badge shows how many are waiting) and tap the sale. If the cart has items you are asked "Replace current sale?".',
      'To throw one away, use its discard button and confirm "Discard parked sale?".',
    ],
    gotchas:
      'Up to 20 sales can be parked. They stay on that tablet: another till, or the web till, cannot see them.',
  },
  {
    id: 'pos_app_offline',
    title: 'Sell offline on the POS app (no internet)',
    keywords: [
      'offline',
      'no internet',
      'sell offline',
      'internet down',
      'network down',
      'offline mode',
      'connection lost',
      'sync',
      'sales waiting to sync',
    ],
    route: '/sales/transaction',
    steps: [
      'Keep selling as normal when the connection drops. The banner says "No connection — sales are being recorded and will sync automatically".',
      'Each sale made offline is saved on the tablet, and its result screen says "Sale recorded": the receipt is ready once it syncs.',
      'When the connection is back the app sends the waiting sales by itself ("Syncing N sales…"). If some are still waiting, tap "N sales waiting to sync — tap to retry now".',
    ],
    gotchas:
      'Offline sales get their order and receipt numbers when they sync, and only then show in Orders on the admin. Products, prices and stock come from the copy the tablet last downloaded (it refreshes every 15 minutes while online). If the server turns a sale down while online, it is not queued: the app shows the reason. The web till needs a connection.',
  },
  {
    id: 'pos_app_settings',
    title: 'POS app settings: store, fulfilment location, tax and order type',
    keywords: [
      'pos app settings',
      'fulfilment location',
      'fulfillment location',
      'change location pos app',
      'switch store pos',
      'tax on pos app',
      'no tax pos app',
    ],
    route: '/sales/transaction',
    steps: [
      'Open Settings in the POS app.',
      'Store: shown when you have more than one; pick the one you are selling for.',
      'Fulfilment Location: the location whose stock the till sells from.',
      'Tax: "Apply <tax>" adds your store\'s tax; "No tax" sells without it.',
      'Order Type (Enterprise only): "Stock first" (paid at the counter, goods handed over now) or "Payment first" (sent to an invoice, paid later).',
    ],
    gotchas:
      'Empty the cart first: with items in it the app says "Cart not empty". Until a location is chosen, Sell shows "No location selected". On a tablet the store and location also sit at the foot of the side menu for a quick switch.',
  },
  {
    id: 'pos_app_orders',
    title: "See today's sales, and find or refund an order, on the POS app",
    keywords: [
      'pos app orders',
      'today screen',
      'today sales app',
      'find order pos app',
      'refund on pos app',
      'reprint receipt app',
      'total sales today',
    ],
    route: '/sales/orders',
    steps: [
      'Open Orders in the POS app. Today shows Total Sales, the split by payment method and a breakdown of completed, pending and cancelled orders.',
      'To find any order, use "Find an order" and search by order number, customer or address.',
      'Tap an order to see its items and totals; "Receipt" opens its receipt.',
      'For a fulfilled sale, "Refund" asks "Refund this sale?": it marks the order refunded and returns its items to stock.',
    ],
    gotchas:
      'Refunding does not move money: pay the customer back yourself (cash from the till or a transfer). The app refunds whole sales only; for part of a sale or an exchange, use Return on the order in the admin (/sales/orders).',
  },
];
