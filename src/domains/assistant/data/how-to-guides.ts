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
      'Go to Onboarding (/onboarding), or press the setup banner on Home, to see the checklist and how much is done.',
      'A store that sells products gets five tasks, each linking to its page: "Set up payments" (/settings/payment-methods), "Customize your online store" (/online-store), "Set up shipping" (/settings/shipping), "Add your first products" (/products) and "Review your tax settings" (/settings/tax-settings).',
      'A store that takes bookings gets "Add your first service" (/bookings/services) and "Set your availability" (/bookings/schedule) instead of the product and shipping tasks.',
    ],
    gotchas:
      'The checklist is a starting point, not everything worth setting up. Each task has its own guide with the detailed steps.',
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
      'Go to Reports (/reports) to see the catalogue, grouped into Receivables, Payments, Sales, Expenses, Tax, Inventory and Catalog.',
      'Click the report you want to open it.',
      'Use the filter bar at the top to set the date range and any other filters, such as a customer or a location.',
      'Click Export and choose CSV, Excel or PDF.',
    ],
    gotchas:
      'Reports need a plan that includes them; on a lower plan the page opens with an upgrade prompt instead of data. Exports follow the filters you set, so set the date range before exporting. Analytics (/analytics) is dashboards; Reports are tables you can export. I can also run most reports for you and summarise them here.',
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
    title: 'Create another store, or switch between stores',
    keywords: [
      'create store',
      'new store',
      'add store',
      'second store',
      'switch store',
      'change store',
      'multiple stores',
    ],
    route: '/settings/stores',
    steps: [
      'Go to Settings → Stores (/settings/stores) and click "Create store" (or "New store").',
      'Choose what the store is for, "Selling products" or "Taking bookings", then fill in the Store name, Store email, Store URL, Default currency, Default locale and any Additional currencies. Leave "Store is active" on, add a Cover image if you like, and save.',
      'To switch which store you are working in, use the store switcher in the admin header. Most pages (products, orders, stock) show the active store only.',
    ],
    gotchas:
      'How many stores you can have depends on your plan (Plan & billing shows it). Each store has its own products, locations, payment methods and storefront; your team, roles and billing are shared across the business.',
  },
  {
    id: 'contact_form_submissions',
    title: 'Read and reply to contact form messages',
    keywords: [
      'contact form',
      'contact form submissions',
      'contact messages',
      'contact emails',
      'customer enquiry',
      'website messages',
      'inbox',
    ],
    route: '/contact-emails',
    steps: [
      'Go to Contact Emails (/contact-emails), or open a new message from the notification bell.',
      'Use the tabs, All, New, Read, Archived and Spam, to find the message, and click it to open it.',
      'Reply from the message, then mark it read or archive it once it is handled.',
    ],
    gotchas:
      "Only messages sent through your storefront's contact page land here. Spam is filtered into its own tab; check it if a message seems to be missing.",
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
      'There is no "change password" field inside the dashboard — resetting through the emailed link is the only way to set a new one, even when you are already signed in. Your Profile (/profile) covers your name, photo and notifications, not your password.',
  },
  {
    id: 'two_factor_authentication',
    title: 'Set up two-factor authentication (2FA)',
    keywords: [
      '2fa',
      'two factor',
      'two-factor',
      'two step verification',
      'login code',
      'security code',
      'secure account',
    ],
    route: '/settings/access-control',
    steps: [
      'Go to Settings → Users & access (/settings/access-control) and open the "Security & Access" tab.',
      'Under "Two-factor authentication", turn on "Require 2FA for admins" to make it mandatory for admin accounts, and/or "Allow 2FA for staff" to let staff use it.',
      'The same tab sets the Session timeout, an IP allow list and rate limiting.',
    ],
    gotchas:
      'With 2FA on, signing in after 48 hours away asks for a verification code. An account with 2FA cannot sign in to the SalesCenta POS app; it uses the web till instead.',
  },
  {
    id: 'convert_to_lay_buy',
    title: 'Convert an order to lay-buy (goods now, pay later)',
    keywords: [
      'lay buy',
      'lay-buy',
      'layby',
      'pay later',
      'goods now pay later',
      'installment',
      'part payment',
    ],
    route: '/sales/orders',
    steps: [
      'Open the order from Orders (/sales/orders).',
      'At the top of the order, choose "Convert to Lay-buy" (under "More actions" when the order has several).',
      'Confirm with "Yes, convert to lay-buy": the customer takes the items now and pays the rest later.',
      'Record each payment as it comes in with "Record Payment".',
    ],
    gotchas:
      'Lay-buy orders have their own tab in Orders. Removing an item or adding a discount that takes the order below what has been paid asks whether to keep the difference as store credit.',
  },
  {
    id: 'edit_product',
    title: 'Edit, archive or delete a product',
    keywords: [
      'edit product',
      'update product',
      'change price',
      'archive product',
      'delete product',
      'hide product',
      'unpublish product',
    ],
    route: '/products',
    steps: [
      'Go to Products (/products) and click the product.',
      'Change what you need (name, description, prices, stock, photos, video, options, collections, sales channels, SEO) and click "Save changes".',
      'To take it off your storefront without losing it, set its Status to Archived ("not visible to customers") and save. Draft hides it until it is published.',
      "To remove it for good, use the row's actions on the Products list and choose Delete. This deletes the product and all its variants.",
    ],
    gotchas:
      "Sales channels decide where it sells: Online store and/or POS. Price changes apply to new orders only. Each row's actions can also print its barcode labels when Barcodes is on.",
  },
  {
    id: 'fulfill_order',
    title: 'Fulfill an order (or send it to the warehouse)',
    keywords: [
      'fulfill order',
      'fulfil order',
      'complete order',
      'mark as fulfilled',
      'mark delivered',
      'request dispatch',
      'send to warehouse',
    ],
    route: '/sales/orders',
    steps: [
      'Open the paid order from Orders (/sales/orders).',
      'At the top, press "Fulfill Order" and confirm "Yes, fulfill order": stock comes off its location and the order is marked fulfilled.',
      'If a warehouse team packs it instead, press "Request Dispatch" and confirm "Yes, send to warehouse". It then waits in Dispatches (/inventory/dispatches) until they confirm it.',
    ],
    gotchas:
      'Which button shows depends on the order and on whether the location ships directly. "Cancel Dispatch Request" calls it back before the warehouse confirms. A fulfilled order can be refunded or returned, but not cancelled.',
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
    title: 'Set booking working hours, days off and appointments',
    keywords: [
      'booking schedule',
      'working hours',
      'opening hours',
      'availability',
      'closures',
      'day off',
      'holiday',
      'appointment',
      'book appointment',
      'staff hours',
    ],
    route: '/bookings/schedule',
    steps: [
      'Working hours are per staff member: go to Bookings → Services, open the Staff tab, and open the person (or "New staff member" to add one).',
      'Set their weekly Working hours ("Quick set" fills a typical week; "Add shift" adds another block on a day) and click "Save hours".',
      'For a holiday, closure or one-off hours, use "Add override" on the same page and choose "Close this day" or "Set custom hours" for that date.',
      'Go to Bookings → Schedule (/bookings/schedule) to see appointments by staff member, in calendar or list view. "New appointment" books someone in yourself: Service, Date, Time slot, the customer and party size.',
    ],
    gotchas:
      "Whether bookings need your approval, and where they take place, are in Settings → Bookings (/settings/bookings). Times use the store's timezone.",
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
      'downgrade',
      'subscription',
      'billing',
      'cancel subscription',
      'auto renew',
      'renewal',
    ],
    route: '/billing',
    steps: [
      'Go to Plan & billing (/billing) to see your Current plan, billing cycle, status and what it includes (team members, stores, credits per month).',
      'To change plan, open "Choose your plan" (/billing/plans), pick one and follow the checkout.',
      'To stop renewing, switch off Auto-renew and confirm "Turn off auto-renew?". The plan stays until the end of the period you paid for.',
    ],
    gotchas:
      'Marketing credits are separate from the plan: buy them in Credits (/marketing/credits).',
  },
  {
    id: 'buy_marketing_credits',
    title: 'Buy or top up marketing credits',
    keywords: [
      'buy credits',
      'top up credits',
      'credits',
      'marketing credits',
      'sms credits',
      'campaign credits',
    ],
    route: '/marketing/credits',
    steps: [
      'Go to Credits (/marketing/credits) to see the Available balance, Lifetime credits and Total used.',
      'Click "Buy credits", choose an amount and pay.',
      'The list below shows every top-up and campaign send; filter it by Email or SMS.',
    ],
    gotchas:
      'Credits pay for campaign sends. Your plan may include credits each month (Plan & billing shows how many).',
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
      'This is your company/business profile. Individual store records (for multi-store setups) are managed at Settings → Stores (/settings/stores), and your own profile is at Profile (/profile).',
  },
  {
    id: 'add_product',
    title: 'Add a new product',
    keywords: [
      'add product',
      'create product',
      'new product',
      'list a product',
      'upload product',
      'product with sizes',
      'product variants',
    ],
    route: '/products/new',
    steps: [
      'Go to Products (/products) and click "Add product".',
      'Under "Basic information", enter the Name and a Description.',
      'Choose the Product type: "One price and stock" for a single item, or "Has options" for sizes, colours and the like. With options, add each Option name and its Values, and the variants are made for you.',
      'For one price and stock, fill in the Regular price, Sale price (optional), Cost price, In stock, Low stock at, SKU and Barcode, and the weight and size if you ship by weight.',
      'Add photos (and a video if you like), pick Collections, and set Sales channels: Online store and/or POS. MOQ sets the least a customer can order.',
      'Optionally fill "Product details" and SEO, set the Status (Draft to keep it hidden, Published to sell it), then click "Create & continue".',
    ],
    gotchas:
      'Cost price feeds your profit reports. A product with options gets its prices and stock per variant on the next screen. To add many at once, use "Import products" from the Products page\'s actions menu.',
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
    title: 'Send an email marketing campaign',
    keywords: [
      'email campaign',
      'newsletter',
      'send email to customers',
      'marketing email',
      'bulk email',
      'promotion email',
      'campaign',
      'sender email',
    ],
    route: '/marketing/campaigns/new',
    steps: [
      'Go to Campaigns (/marketing/campaigns) and click "New Campaign".',
      'Template: pick a starting point (e.g. Newsletter, New Arrival, Promotion).',
      'Content: write the Subject line, the Preview text and the Email content with the block builder.',
      'Preview: check how it looks.',
      'Audience: choose who it goes to under "Send to".',
      'Send: check the Recipients and "Credits needed", send yourself a test with "Send test email", then send it now or schedule it.',
    ],
    gotchas:
      'Campaigns need the "Email & SMS campaigns" plugin on (Plugins, /plugins) and enough credits (Credits, /marketing/credits). The sender name and branding come from Settings → Email (/settings/email-configuration). Each campaign\'s opens and clicks show on its page.',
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
    title: 'Create a discount code (coupon) for your online store',
    keywords: [
      'discount code',
      'coupon',
      'promo code',
      'voucher',
      'create discount',
      'percentage off',
      'free shipping code',
      'sale code',
      'first order discount',
    ],
    route: '/marketing/discounts/new',
    steps: [
      'Go to Marketing → Discounts (/marketing/discounts) and click "Create Discount".',
      'Enter the Code customers will type (e.g. SUMMER25) and, if you like, a Description.',
      'Choose the Discount type, "Percentage off", "Fixed amount off" or "Free shipping", and its value. A percentage can have a "Maximum discount amount".',
      'Set any limits: "Minimum purchase amount", "Total uses", "Uses per customer", "Who can use this code" (All customers or First-time customers only) and the Starts and Ends dates.',
      'Leave Active on and click "Create discount".',
    ],
    gotchas:
      'Customers enter the code at checkout on your online store. The Discounts list shows how often each code was used; open a code to change it, or turn Active off to stop it. To take money off one order instead, open the order and use "Edit order" → Discount; at the till, use the Discount button.',
    mobile: {
      steps: [
        'In the app, open More → Promotions → Discounts and create a code.',
        'The fields match the web: Code, Discount type (Percentage off, Fixed amount off or Free shipping), limits, who can use it, dates and Active.',
      ],
      gotchas:
        'Customers enter the code at checkout on your online store. To discount a single order, open it from Orders and use its discount action.',
    },
  },
  {
    id: 'payment_method_setup',
    title:
      'Set up how customers pay (bank transfer, cash, WhatsApp, card, international)',
    keywords: [
      'payment methods',
      'accept payments',
      'set up payments',
      'paystack',
      'card payments',
      'bank transfer',
      'cash on delivery',
      'whatsapp payment',
      'stripe',
      'get paid',
    ],
    route: '/settings/payment-methods',
    steps: [
      'Go to Settings → Payment methods (/settings/payment-methods).',
      'Manual tab: switch on Bank transfer, Cash and/or WhatsApp. Bank transfer uses the bank account you choose; WhatsApp needs the number, including the country code. Press Settings on a method to change its details, then Save.',
      'Online tab: card payments through Paystack. Under "Where should Paystack pay you?" choose your payout account. Your share of each sale is paid straight into that account. Add the account first in Bank accounts (/settings/bank-accounts).',
      'International tab: switch on international card payments (Stripe) and "Choose currencies" to let customers abroad pay in their own currency.',
    ],
    gotchas:
      "You don't enter Paystack keys: SalesCenta runs the connection, and card payments stay hidden at checkout until a payout account is chosen. International sales are paid out from your Payout wallet (/wallet), not straight to your bank.",
    mobile: {
      steps: [
        'In the app, open More → Getting paid → Payment methods.',
        'Switch on the manual methods you take (bank transfer, cash, WhatsApp). For card payments, choose the payout account Paystack should pay into; add it first under More → Getting paid → Bank accounts.',
      ],
      gotchas:
        'There are no Paystack keys to enter: card payments stay hidden at checkout until a payout account is chosen.',
    },
  },
  {
    id: 'invite_team_member',
    title: 'Invite a team member and give them access',
    keywords: [
      'invite team member',
      'add staff',
      'add user',
      'invite user',
      'add employee',
      'staff access',
      'team',
      'give access',
    ],
    route: '/settings/invite',
    steps: [
      'Go to Settings → Users & access (/settings/access-control) and click "Invite user".',
      'Enter their Name and Email.',
      'Assign a role, or turn on "Create new role" and give it a name.',
      'Under "Stores and locations", tick the stores and locations they work at; "Make home" marks their main location.',
      'Click "Send invite". They get an email to set up their account.',
    ],
    gotchas:
      'The role decides what they can see and do; the locations decide where (for example, which till location and which stock they work with). Change either later from their row in Users & access. Ask me "who is on my team" to see everyone\'s role.',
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
    id: 'shipping_options',
    title:
      'Set up delivery options and fees (by region or weight, with free delivery)',
    keywords: [
      'shipping',
      'delivery fee',
      'shipping rates',
      'shipping zones',
      'delivery options',
      'charge for delivery',
      'free delivery',
      'free shipping over',
      'shipping by weight',
      'nationwide delivery',
    ],
    route: '/settings/shipping',
    steps: [
      'Go to Settings → Shipping (/settings/shipping), on the "Shipping Options" tab, and click "Add Option".',
      'Give it a Name (e.g. "Lagos Island" or "Nationwide").',
      'Under "Delivers to", pick the regions it covers. Shoppers see it when the state they enter at checkout is on the list; with no regions picked, every state sees it.',
      'Under "How do you charge for delivery?" choose "Flat fee" (same fee for every order) or "By weight" (set weight bands with "Add weight band", and "Add a fee for heavier orders").',
      'Optionally turn on "Free delivery on bigger orders" and enter the order amount from which delivery is free.',
      'Click "Add Option". Options can be switched off or deleted from the list.',
    ],
    gotchas:
      'By weight uses the weight on each product variant, so set weights on your products first. The free-delivery amount counts the items after discounts. Pickup points are on the Pickup tab of the same page.',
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
    title: 'Create a payment link to get paid without the storefront',
    keywords: [
      'payment link',
      'pay link',
      'send payment link',
      'request payment',
      'collect deposit',
      'invoice link',
      'checkout link',
    ],
    route: '/sales/payment-links',
    steps: [
      'Go to Orders → Payment Links (/sales/payment-links) and create a new link.',
      'In "New Payment Link", enter the Title (e.g. "Deposit for Custom Order"), an optional Description the customer sees, the Amount and Currency, and optionally Max uses and an Expiry date.',
      'Click "Create Link", then use Copy on its row to share it by WhatsApp, email or anywhere.',
      'Each link\'s actions menu has "View payments", "Deactivate" (or Activate) and Delete.',
    ],
    gotchas:
      'Payment Links needs the "Payment links" plugin on (Plugins, /plugins); without it the page is hidden from the sidebar. The link opens a checkout page where the customer pays.',
    mobile: { available: false },
  },
  {
    id: 'loyalty_program_setup',
    title: 'Set up a loyalty points programme',
    keywords: [
      'loyalty',
      'loyalty points',
      'reward points',
      'points program',
      'redeem points',
      'customer rewards',
    ],
    route: '/loyalty',
    steps: [
      'Turn on the "Loyalty points" plugin in Plugins (/plugins) if Loyalty is not in the sidebar.',
      'Go to Loyalty (/loyalty), set the programme to Active, and click "Edit rates".',
      'Set how many points are earned per amount spent, the Point value (₦) and the minimum points to redeem, then click "Save rates".',
      'Customers earn points automatically when an order is marked paid.',
      'To redeem: on the order, use the "Loyalty points" card and "Apply discount", enter the points and apply. On the POS app, use the Loyalty tab in Discount.',
    ],
    gotchas:
      'Points are company-wide, not per store. The web till does not redeem points; the POS app and the order page do. The Loyalty page lists your top customers by points.',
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
    title: 'Create a manual order (WhatsApp, Instagram, phone or walk-in)',
    keywords: [
      'manual order',
      'create order',
      'new order',
      'whatsapp order',
      'instagram order',
      'phone order',
      'order for a customer',
    ],
    route: '/sales/orders/new',
    steps: [
      'Go to Orders (/sales/orders) and click "Create Manual Order" to open "New order" (/sales/orders/new).',
      'Pick the Customer ("Find or add a customer"); their saved address goes on the order.',
      'Under "Order details", choose the Sales channel (e.g. Walk-in, WhatsApp, Instagram), the Fulfilment location, and on Enterprise the Order type. The currency is the store\'s own.',
      'Click "Add products" to pick items (the stock shown is at that location), then change quantities or prices on each line. "Add custom item" adds a line that is not a product, such as a fee.',
      'Click "Create order". It opens on its own page, where you add a discount or shipping ("Edit order"), record payment and fulfil it.',
    ],
    gotchas:
      'A manual order can be paid in parts with "Record Payment". For a sale at the counter, the till (Point of Sale) is quicker.',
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
    title: 'Set up a pickup point for online orders',
    keywords: [
      'pickup',
      'pickup location',
      'click and collect',
      'collect in store',
      'store pickup',
    ],
    route: '/settings/shipping',
    steps: [
      'Go to Settings → Shipping (/settings/shipping) and open the Pickup tab.',
      'Create a pickup location. In "Create Pickup Location", enter the Name and choose the Origin (the stock location it draws from).',
      'Under "Pickup Address", enter Address line 1 (and line 2 if needed) and the State.',
      'Leave Active on and click "Create".',
    ],
    gotchas:
      'Shoppers can then choose pickup at checkout. Each pickup point draws stock from its Origin location.',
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
    title: 'Issue an invoice for an order or quote',
    keywords: [
      'issue invoice',
      'create invoice',
      'send invoice',
      'make an invoice',
      'bill a customer',
      'invoice a customer',
    ],
    route: '/sales/invoices',
    steps: [
      'Invoices are made from orders and quotes, not from a blank form. On an order, press "Issue Invoice"; a Payment First sale gets its invoice as it is made.',
      'Open the draft from Invoices (/sales/invoices). While it is a draft you can change the Date, the Due date and the lines; press Save.',
      'Press "Issue invoice", choose the bank account to show on it and confirm.',
      'Share it with its link or PDF, and record payments against it with "Record Payment".',
    ],
    gotchas:
      'Invoices need the Invoices plugin on, or "Enable invoicing" in Settings → Invoice template (/settings/invoice-template); it is always on for Enterprise. An issued invoice is locked: dates and lines can no longer change.',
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
    title:
      'Connect Google Analytics, Meta Pixel, Zoho Books or Google Calendar',
    keywords: [
      'integration',
      'google analytics',
      'ga4',
      'meta pixel',
      'facebook pixel',
      'zoho',
      'zoho books',
      'google calendar',
      'connect app',
    ],
    route: '/settings/integrations',
    steps: [
      'Go to Settings → Integrations (/settings/integrations).',
      'Google Analytics 4: switch it on, open Settings and enter the Measurement ID (G-XXXXXXXXXX, from GA4 under Admin → Data streams → Web).',
      'Meta Pixel: switch it on, open Settings and enter the Pixel ID from Meta Events Manager.',
      'Zoho Books: press Connect and sign in to Zoho, then set the organization and turn the sync on. Quotes can then be sent to Zoho from their page.',
      'Google Calendar: connect it and turn on "Sync bookings to Google Calendar".',
    ],
    gotchas:
      'Analytics and pixel IDs only track your storefront once saved. Disconnect any integration from the same card.',
    mobile: { available: false },
  },
  {
    id: 'add_customer',
    title: 'Add a customer',
    keywords: [
      'add customer',
      'create customer',
      'new customer',
      'save customer details',
      'business customer',
    ],
    route: '/customers/new',
    steps: [
      'Go to Customers (/customers) and click "Add customer".',
      'Under "Customer details", enter the Display name (the only required field; for a business, its name).',
      'Optionally add the Company, the Contact person\'s first and last name, Email, Phone and Tax ID, and tick "Marketing opt-in" if they agree to marketing.',
      'Add their Address if you deliver to them, then click "Create customer".',
    ],
    gotchas:
      'Customers who buy online are added automatically. Edit a customer later from their page; to bring in many at once, use "Import customers".',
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
    title: 'Import customers from a spreadsheet (CSV, Excel or Shopify)',
    keywords: [
      'import customers',
      'bulk upload customers',
      'upload customer list',
      'csv customers',
      'shopify customers',
      'excel customers',
    ],
    route: '/customers',
    steps: [
      'Go to Customers (/customers) and click "Import customers".',
      'Upload a CSV or XLSX file. "Download example template" gives you the layout; a Shopify customer export is recognised ("Shopify detected") and mapped for you.',
      'Under "Map your columns to the correct fields", check each column (First Name, Last Name, Email, Phone, Address, Company, Note, Marketing Opt-in) and fix any that mapped wrongly.',
      'Click "Upload".',
    ],
    gotchas: null,
    mobile: { available: false },
  },
  {
    id: 'add_inventory_location',
    title: 'Add a stock location (warehouse or shop)',
    keywords: [
      'add location',
      'new location',
      'warehouse',
      'add warehouse',
      'add shop',
      'branch',
      'inventory location',
      'store location',
    ],
    route: '/settings/locations',
    steps: [
      'Go to Settings → Locations (/settings/locations) and click "Create location".',
      'Enter the Name (e.g. "Main Warehouse"); the Code fills in from it.',
      'Choose the Type: Warehouse or Retail.',
      'Fill in the address (address lines, city, state, postal code, country).',
      'Leave "Location is active" on. "Fulfill online orders from this location" starts on for a warehouse and off for a shop; change it if needed. Click "Create location".',
    ],
    gotchas:
      "The till sells from retail locations. Online orders ship from locations that fulfil online orders, picked by the customer's state. Assign people to a location in Users & access so they can work there.",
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
    title: 'Add or change a tax rate (VAT)',
    keywords: [
      'tax',
      'vat',
      'add tax',
      'tax rate',
      'sales tax',
      'inclusive tax',
      'charge vat',
    ],
    route: '/settings/tax-settings',
    steps: [
      'Go to Settings → Taxes (/settings/tax-settings) and click "Add tax".',
      'Enter the Tax name (e.g. VAT), a Code if you use one, and the Tax percentage (e.g. 7.5).',
      'Under "Where this tax applies", tick "Website checkout" and/or "POS checkout".',
      'Turn on "Inclusive tax" if your prices already include it, and "Default tax" to apply it wherever no tax is chosen. Leave Active on.',
      'Click "Create tax". To change one later, open it from the list and "Save changes".',
    ],
    gotchas:
      'Online checkout adds tax only when charging tax at checkout is turned on for the store. At the till, tax is switched on or off in Till settings.',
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
    title: 'Create a collection (category) for your products',
    keywords: [
      'collection',
      'create collection',
      'category',
      'create category',
      'group products',
      'product category',
    ],
    route: '/collections',
    steps: [
      'Go to Products → Collections & Colours (/collections) and click "New collection".',
      'Under "Basic information", enter the Name and a Description. "After content" adds text shown below the products.',
      'Optionally fill the SEO Meta title and Meta description, choose a Parent to nest it, and upload a Category image.',
      'Leave the Status Active (switch it off to hide the collection) and click "Create".',
    ],
    gotchas:
      "Add products to it from each product's Collections field. The Colours tab on the same page manages the colour swatches your products use.",
    mobile: {
      steps: [
        'In the app, go to the Products tab and switch to the "Collections" tab.',
        'Tap the "+" button, enter a Name and optional description, and create.',
      ],
    },
  },
  {
    id: 'create_bundle',
    title: 'Create a product bundle (gift set or kit)',
    keywords: [
      'bundle',
      'create bundle',
      'gift set',
      'product kit',
      'combo',
      'buy together',
    ],
    route: '/products/bundles/new',
    steps: [
      'Turn on the Bundles plugin in Plugins (/plugins) if Bundles is not under Products.',
      'Go to Products → Bundles (/products/bundles) and create a bundle.',
      'Enter the Name, a Description and the "Bundle discount (%)".',
      'Under Components, open "Add bundle components" and pick the products and how many of each (at least two). Customers choose the variant of each at checkout.',
      'Optionally add Categories and the product-detail text, then click "Create bundle".',
    ],
    gotchas:
      "The bundle's price is the components' prices less the bundle discount, so it follows their prices.",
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
    title: 'Generate barcodes and print labels',
    keywords: [
      'barcode',
      'barcodes',
      'generate barcodes',
      'print labels',
      'barcode labels',
      'sticker labels',
      'thermal printer',
    ],
    route: '/products',
    steps: [
      'Turn on the Barcodes plugin in Plugins (/plugins) if you have not already.',
      'Go to Products (/products), open the actions menu at the top and choose "Barcodes and labels".',
      'Press "Generate missing barcodes" to give every variant without one its barcode (safe to run any time). "Regenerate all" overwrites every barcode and asks you to confirm, because labels already printed will stop scanning.',
      'To print, choose the Label format (a sheet for a regular printer, or one label per page for a thermal label printer such as Zebra, TSC or Xprinter) and press "Print all". For one product, use "Print labels" in its row\'s actions.',
    ],
    gotchas:
      'With the plugin on, new variants get a barcode automatically. Barcodes need a plan that includes them. Scan them at the till with a USB or Bluetooth scanner.',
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
    title: 'Price a quote, send it, and turn it into an order',
    keywords: [
      'quote',
      'convert quote',
      'quote to order',
      'price a quote',
      'send quote',
      'rfq',
      'quote request',
    ],
    route: '/sales/rfqs',
    steps: [
      'Go to Quotes (/sales/rfqs) and open the quote (or click "New Quote" to start one yourself).',
      'Under Items, use "Add New Row" to add the products and quantities, set prices, and add custom items if needed. Add Payment terms if you like.',
      'Send it with "Send to customer": they get the quote PDF by email, with an optional message. "Download PDF" saves a copy.',
      'When they agree, click "Create Order". In "Create Order from Quote", choose the Customer (optional), Sales Channel, Fulfillment Model, Origin Inventory Location and Currency, then click "Create Order".',
    ],
    gotchas:
      'The status (New, In progress, Converted, Archived) tracks where each quote is. With Zoho Books connected, "Send to Zoho" copies it there.',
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
    title: 'Recover an abandoned cart',
    keywords: [
      'abandoned cart',
      'cart recovery',
      'left items in cart',
      'recover cart',
      'recovery email',
    ],
    route: '/sales/abandoned-carts',
    steps: [
      'Turn on "Abandoned cart recovery" in Plugins (/plugins). From then on, a signed-in customer who leaves without paying gets a reminder email about an hour later.',
      'To follow up yourself, go to Abandoned Carts (/sales/abandoned-carts) and open the cart.',
      'If it has the customer\'s email, press "Send recovery email" (or "Resend recovery email").',
    ],
    gotchas:
      'Only carts from signed-in customers can be recovered, since a guest leaves no email. A cart counts as abandoned after an hour of quiet.',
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
    title: 'Move stock between locations (transfers: dispatch and receive)',
    keywords: [
      'transfer stock',
      'move stock',
      'stock transfer',
      'send stock to shop',
      'receive transfer',
      'dispatch transfer',
      'transfer between stores',
      'in transit',
    ],
    route: '/inventory/transfers',
    steps: [
      'Go to Inventory → Transfers (/inventory/transfers) and click "New transfer" (or "Transfer" on the Inventory page for that location).',
      'Choose From and To, add a Reference and Notes if you like, add the items and quantities, and click "Create transfer". This is a draft: no stock moves yet.',
      'Someone at the origin opens the transfer and presses Dispatch: they confirm what is "Sending" on each line, add a note (driver, vehicle, waybill) and press Dispatch. The stock leaves the origin and is in transit.',
      'Someone at the destination presses Receive: they count what arrived, record anything Damaged or missing, and press "Record receipt". Only what arrived goes into their stock.',
      'If anything was short, a manager uses "Settle shortfall" to write it off or send it back. A manager can also Recall a transfer in transit, which returns the stock to the origin.',
    ],
    gotchas:
      'People act only for the locations they work at: dispatch from yours, receive at yours. Owners and managers can do every step. Sales Leads request stock instead (see the request guide). A transfer can go to a location in another of your stores; products missing there are created as drafts.',
    mobile: {
      steps: [
        'In the app, open More → Stock → Transfers and open the transfer.',
        'Use Dispatch at the origin and Receive at the destination, the same steps as on the web: confirm what was sent, then count what arrived.',
      ],
      gotchas:
        'Stock leaves the origin at Dispatch and arrives only for what is received.',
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
    title: 'Write a blog post',
    keywords: [
      'blog',
      'blog post',
      'write article',
      'publish post',
      'content marketing',
    ],
    route: '/content/blog/new',
    steps: [
      'Turn on the Blog plugin in Plugins (/plugins) if Blog is not in the sidebar.',
      'Go to Blog (/content/blog) and add a post ("Add blog post").',
      'Enter the title (the address slug fills in from it) and write the post.',
      'Optionally add a focus keyword for the SEO score, a short summary, a Cover image and related products, and set the status.',
      'Click "Create post".',
    ],
    gotchas: "Posts appear on your storefront's blog page once published.",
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
    title: 'Upload an image to your Files library',
    keywords: [
      'upload image',
      'upload file',
      'media library',
      'files',
      'images library',
    ],
    route: '/content/files',
    steps: [
      'Go to Files (/content/files) and click Upload.',
      'In "Upload image", drop an image or click to choose one.',
      'Change the File name if needed and click "Upload".',
    ],
    gotchas:
      'Everything in Files can be reused across your pages, blog posts and products. Product photos can also be uploaded straight on the product.',
    mobile: {
      steps: [
        'In the app, go to the More tab \u2192 Files and tap the upload button.',
        'Pick an image from the device, adjust the name if needed, and upload.',
      ],
    },
  },
  {
    id: 'invoice_template_branding',
    title: 'Brand your invoices (layout, logo, details, bank accounts)',
    keywords: [
      'invoice template',
      'invoice branding',
      'invoice logo',
      'customize invoice',
      'invoice design',
      'enable invoicing',
    ],
    route: '/settings/invoice-template',
    steps: [
      'Go to Settings → Invoice template (/settings/invoice-template). "Enable invoicing" switches invoices on for the store.',
      'Template tab: pick the layout; the preview updates as you choose.',
      'Branding tab: fill in the Supplier name, Billing email, Supplier address, Phone and Tax ID, then save. Upload the invoice logo below the form and click "Save logo".',
      'Bank accounts tab: the bank accounts shown on invoices, which you add in Settings → Bank accounts (/settings/bank-accounts).',
    ],
    gotchas:
      'Quotes have their own branding in Settings → Quote branding (/settings/quote-branding).',
    mobile: { available: false },
  },
  {
    id: 'customize_online_store',
    title: 'Customise your online store (theme, homepage, header, footer)',
    keywords: [
      'customize website',
      'customise store',
      'edit website',
      'online store design',
      'theme',
      'change theme',
      'homepage',
      'storefront design',
      'publish website',
    ],
    route: '/online-store',
    steps: [
      'Go to Storefront (/online-store). Click your active theme to open the Customiser, or another available theme to try it.',
      'In the Customiser, pick a section on the left: Appearance, Header, Homepage, Home sections, Product page, Footer, SEO, and About, Contact or Services when your store has them.',
      'Edit it and watch the preview; switch between Desktop, Tablet and Mobile at the top. Changes are kept as a draft.',
      'Click Publish and confirm "Publish changes?" to put them live. It warns you first if the store has no products or no payment method yet.',
    ],
    gotchas:
      'Nothing changes on your live site until you publish. Your web address is set in Settings → Domains (/settings/domains).',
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
      'Scan a barcode or search to add items at the till (works with USB or Bluetooth scanners), or sell a custom item',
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
    title:
      "Change an item's price or quantity for one sale, or remove it, in the till cart",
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
    title:
      'Take money off a whole till sale (discount, % or amount) or add a shipping fee',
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
  // ── More areas, verified 2026-11-17 against the admin ────────────────
  {
    id: 'request_stock',
    title: 'Request stock for your shop from another location (Sales Leads)',
    keywords: [
      'request stock',
      'ask for stock',
      'need more stock',
      'stock request',
      'restock my shop',
      'accept request',
      'decline request',
    ],
    route: '/inventory/transfers/request',
    steps: [
      'Go to Inventory → Transfers (/inventory/transfers) and click "Request stock".',
      'Choose the location to ask and your own shop, add the items and quantities you need, add a note if you like, and send the request.',
      'People at that location (and managers) are notified. They open it with "Review request" and either "Accept request", which makes it a draft they adjust and dispatch, or "Decline request" with a reason that you see.',
      'When it arrives, press Receive on the transfer and count what came in.',
    ],
    gotchas:
      'Requesting is for Sales Leads, for the locations they work at. Owners and managers send stock with "New transfer" instead, and can change or answer any request.',
    mobile: { available: false },
  },
  {
    id: 'bank_accounts',
    title: 'Add a bank account (for card payouts, invoices and bank transfers)',
    keywords: [
      'bank account',
      'add bank account',
      'payout account',
      'where do i get paid',
      'account details on invoice',
      'bank details',
      'proof of payment',
    ],
    route: '/settings/bank-accounts',
    steps: [
      'Go to Settings → Bank accounts (/settings/bank-accounts) and click "Add account".',
      'Enter a Label (e.g. "Main account"), the Bank, the Account number and the Account name, and a Tax ID if it should print on invoices.',
      'Under "Where this account is used", tick "Invoices & quotes" and/or "Checkout & bookings".',
      'Optionally add Instructions for customers (such as using their order number as the reference) and tick "Ask for proof of payment".',
      'Click "Add account". The list marks accounts that are Verified.',
    ],
    gotchas:
      "To get card payments, choose this account as Paystack's payout account in Payment methods (/settings/payment-methods). International payouts from your Payout wallet go to the account set there too.",
    mobile: {
      steps: [
        'In the app, open More → Getting paid → Bank accounts and add the account with the same details as on the web.',
      ],
      gotchas: null,
    },
  },
  {
    id: 'international_payouts_wallet',
    title: 'International card sales and your Payout wallet',
    keywords: [
      'payout',
      'wallet',
      'international payments',
      'sell abroad',
      'foreign currency',
      'when do i get paid',
      'withdraw',
      'stripe payout',
      'commission',
    ],
    route: '/wallet',
    steps: [
      'Switch on international card payments in Settings → Payment methods (/settings/payment-methods), International tab, and choose the currencies.',
      'Go to Finance → Payout (/wallet) to see each international sale: the Amount, the Commission and what "You get".',
      'Each sale moves from Held (released 14 days after its order is fulfilled) to Next payout, then "In a payout", then Paid. SalesCenta pays out on Mondays, to the payout account shown on the page.',
      'Pick a "Date range" to see a different period.',
    ],
    gotchas:
      'This wallet is for international sales only. Local card payments through Paystack go straight into your chosen bank account. If the page says "No payout account yet", add one in Settings → Bank accounts.',
    mobile: {
      steps: [
        'In the app, open More → Getting paid → Payout to see held, upcoming and paid amounts.',
      ],
      gotchas: null,
    },
  },
  {
    id: 'turn_on_plugin',
    title: 'Turn features on or off (Plugins)',
    keywords: [
      'plugins',
      'turn on feature',
      'enable feature',
      'missing from sidebar',
      'cannot find page',
      'hide feature',
      'add-ons',
    ],
    route: '/plugins',
    steps: [
      'Go to Settings → Plugins (/plugins).',
      'Find the feature: Selling (Invoices, Follow-ups, Payment links, Bundles), Marketing (Email & SMS campaigns, Loyalty points, Abandoned cart recovery, Blog) or Stock (Barcodes).',
      'Switch it on. Its pages appear in the sidebar straight away.',
    ],
    gotchas:
      'All of these start off, to keep the admin simple. Turning one off hides it; nothing is deleted. Follow-ups needs an add-on, Invoices are always on for Enterprise, and some features also need a plan that includes them.',
    mobile: {
      steps: ['In the app, open More → Plugins and integrations.'],
      gotchas: null,
    },
  },
  {
    id: 'booking_settings',
    title: 'Booking approval and where bookings take place',
    keywords: [
      'booking approval',
      'approve bookings',
      'manual approval',
      'booking location',
      'booking address',
      'booking settings',
    ],
    route: '/settings/bookings',
    steps: [
      'Go to Settings → Bookings (/settings/bookings).',
      'Approval: bookings confirm automatically when a time is free. Turn on "Require approval" to accept each one yourself.',
      'Location: enter where bookings take place. This address goes on the calendar invite customers get.',
    ],
    gotchas:
      'The page only works for a store that takes bookings; turn bookings on for the store in Settings → Stores first.',
    mobile: { available: false },
  },
  {
    id: 'record_payment',
    title: 'Record a payment on an order or invoice',
    keywords: [
      'record payment',
      'mark as paid',
      'customer paid',
      'add payment',
      'part payment',
      'balance payment',
      'payment received',
    ],
    route: '/sales/orders',
    steps: [
      'Open the order from Orders (/sales/orders), or the invoice from Invoices (/sales/invoices), and press "Record Payment".',
      'Enter the Amount and choose the Payment method: Bank Transfer, Cash, Card (manual), Other, or Store credit when the customer has some.',
      'Save. A part payment leaves the rest as the balance; record the next payment the same way.',
    ],
    gotchas:
      'If the customer paid more than was owed, enter the full amount and tick "Keep ₦X as the customer\'s store credit". Each payment gets its own receipt in the order\'s Payments card.',
  },
  {
    id: 'edit_order',
    title: 'Change an order: add items, discount, shipping or customer',
    keywords: [
      'edit order',
      'change order',
      'add item to order',
      'discount an order',
      'add shipping to order',
      'change customer on order',
      'remove item from order',
    ],
    route: '/sales/orders',
    steps: [
      'Open the order from Orders (/sales/orders).',
      'Use "Edit order" at the top: Add Item (manual and quote orders), Discount or Shipping.',
      'To take an item off or change a quantity, use the bin or the − on its line in Items.',
      'To put the order under a different customer, use "Change customer" on its customer card; this works on finished orders too.',
    ],
    gotchas:
      '"Edit order" is not on online orders. If a change takes a paid order below what was paid, you are asked whether to keep the difference as store credit.',
  },
  {
    id: 'record_expense',
    title: 'Record an expense',
    keywords: [
      'expense',
      'record expense',
      'add expense',
      'business expense',
      'spending',
      'costs',
      'receipt photo',
    ],
    route: '/sales/expenses/new',
    steps: [
      'Go to Finance → Expenses (/sales/expenses) and click "Record expense".',
      'Enter the Date, the Amount and the Category (or add a new one), and optionally the Supplier, the Period it covers and a Note.',
      'Attach a photo of the receipt if you have one (up to 10 MB) and save.',
    ],
    gotchas:
      'Expenses feed the Profit & Loss and Expenses reports. To add many at once, use Import on the Expenses page.',
  },
  {
    id: 'live_view',
    title: 'See who is on your website right now (Live view)',
    keywords: [
      'live view',
      'visitors now',
      'who is online',
      'real time',
      'website visitors',
      'live visitors',
    ],
    route: '/analytics/live',
    steps: [
      'Go to Analytics (/analytics) and open Live view (/analytics/live).',
      'At the top: Visitors right now, Sales today, Orders today and Website visits today.',
      'Below: Customer behaviour (Browsing, With a cart, Checking out, Just bought), Top locations on the map (World or Nigeria), Pages being viewed and Latest activity.',
    ],
    gotchas: 'Home also shows how many visitors are on the site now.',
  },
  {
    id: 'notification_preferences',
    title: 'Choose your notifications, or change your name and photo (Profile)',
    keywords: [
      'notifications',
      'notification settings',
      'stop emails',
      'push notifications',
      'email alerts',
      'profile',
      'change my name',
      'profile photo',
    ],
    route: '/profile',
    steps: [
      'Open your Profile (/profile) from the menu under your name.',
      '"Profile details" changes your name and photo.',
      'In Notifications, choose Email and/or Push for each kind of alert, just for you.',
    ],
    gotchas:
      'Login codes, password resets and invitations always come by email. Billing emails still reach one owner if every owner turns them off.',
  },
  {
    id: 'assistant_chats',
    title: 'Use the AI Assistant and your saved chats',
    keywords: [
      'ai assistant',
      'assistant',
      'new chat',
      'chat history',
      'previous chats',
      'what can you do',
    ],
    route: '/assistant',
    steps: [
      'Open AI Assistant (/assistant) from the top of the sidebar and ask in plain words, or pick a suggestion such as "Sales this week".',
      'Press "New chat" to start fresh. Each chat is saved once it has an answer, named after your first question, and listed under Today, Yesterday and Previous 7 days.',
      'Click a chat to carry on where you left off. The button at the foot of the icon menu hides or shows the chats list.',
    ],
    gotchas:
      'Chats are kept for 90 days. The assistant reads your business data and explains how to do things, but it cannot change anything for you.',
  },
  // ── Deals: pipeline, follow-ups, activities ──────────────────────────
  // Verified 2026-11-17 against admin src/features/pipeline.
  {
    id: 'deal_create',
    title: 'Add a deal to the pipeline (a new enquiry)',
    keywords: [
      'new deal',
      'add deal',
      'create deal',
      'new enquiry',
      'new lead',
      'sales pipeline',
      'crm',
    ],
    route: '/sales/pipeline',
    steps: [
      'Go to Deals → Pipeline (/sales/pipeline) and add a deal ("New deal").',
      'Pick the Customer (search by name, phone or email), or choose New customer and enter their WhatsApp number and name.',
      'Under "What do they want?", add the products they asked about, or give the deal a name.',
      'Choose the Owner, the Source and the Stage, and when to follow up (Tomorrow, In 3 days, Next week or a date).',
      'Press "Add deal". It appears on the board in that stage.',
    ],
    gotchas:
      'Deals need the Follow-ups plugin on (Plugins, /plugins). Storefront quote requests can open deals by themselves (see the pipeline settings), and a stage can move deals on its own ("Moves here when").',
    mobile: { available: false },
  },
  {
    id: 'deal_progress',
    title: 'Move a deal through the stages, or mark it won or lost',
    keywords: [
      'move deal',
      'deal stage',
      'mark won',
      'mark lost',
      'close deal',
      'lost deal',
      'deal on hold',
    ],
    route: '/sales/pipeline',
    steps: [
      'On the Pipeline board (/sales/pipeline), drag the deal to its new stage, or open the deal and move it from its stage menu.',
      'Putting a deal on hold or marking it lost asks why ("Why is it on hold?", "Why was it lost?"), with a note for next time.',
      'On the deal\'s page, "Mark won" closes it as won and "Mark lost" asks the reason. Both can be undone straight after.',
      '"Move to another pipeline…" in the deal\'s menu moves it to a different pipeline.',
    ],
    gotchas:
      'Switch between Board and List, and between "Deals I own or am on" and "Everyone\'s deals", at the top. The header shows the Open pipeline, its Weighted value (by each stage\'s win chance), and follow-ups Due today and Overdue.',
    mobile: { available: false },
  },
  {
    id: 'deal_follow_up',
    title: 'Log a call or note on a deal, and complete or snooze its follow-up',
    keywords: [
      'follow up',
      'follow-up',
      'log a call',
      'add note to deal',
      'snooze follow up',
      'complete follow up',
      'next step',
      'reminder',
    ],
    route: '/sales/follow-ups',
    steps: [
      'Open the deal from Pipeline or from Follow-ups (/sales/follow-ups).',
      'To record what happened, choose what to log (Note, Call, WhatsApp, Visit, Email, Instagram or Follow-up), write it and save.',
      'For the next follow-up, press "Follow up": choose Done, say what happened, then set the Next step and When; or Snooze it to a later date.',
      'Follow-ups (/sales/follow-ups) lists what needs doing: overdue and today first, then upcoming, and what was done this week.',
    ],
    gotchas:
      'Every open deal keeps a dated next step, and the team gets a reminder each morning of who to follow up. Ask me "who should I follow up today" for the list.',
    mobile: { available: false },
  },
  {
    id: 'pipeline_settings',
    title:
      'Set up pipelines and stages (win chance, follow-up timing, website leads)',
    keywords: [
      'pipeline settings',
      'pipeline stages',
      'add stage',
      'win chance',
      'pipeline template',
      'website leads',
      'manage pipelines',
    ],
    route: '/sales/pipeline/settings',
    steps: [
      'On Pipeline (/sales/pipeline), open "Manage pipelines" (/sales/pipeline/settings).',
      'Rename or reorder pipelines, or add one with "New pipeline". "Change template" swaps a pipeline\'s stages for a template\'s and shows what it adds, removes and where the deals go.',
      'For each stage set its Name, Kind, Win chance, "Follow up after" (days) and "Moves here when" (or "Only by hand"). Add a stage after another, or remove one.',
      'Website leads: turn on "Open a deal for each request" and choose the Pipeline and Owner, so every storefront quote request becomes a deal.',
    ],
    gotchas: 'Only owners and managers can change pipelines.',
    mobile: { available: false },
  },
  {
    id: 'team_activity',
    title: "See the team's sales activity (calls, visits, follow-ups)",
    keywords: [
      'team activity',
      'activities',
      'what has the team done',
      'sales activity',
      'calls made',
    ],
    route: '/sales/activities',
    steps: [
      'Go to Deals → Activities (/sales/activities).',
      'Filter by kind (Follow-ups, Calls, WhatsApp, Visits, Emails, Instagram, Notes) and by period (Today, This week, Last week, This month or All time).',
    ],
    gotchas:
      "Only owners and managers see the whole team's activity; everyone else sees their own work on each deal and in Follow-ups.",
    mobile: { available: false },
  },

  // ── Settings: email and quote branding ──────────────────────────────
  {
    id: 'email_sender_settings',
    title: 'Set the sender name, logo and footer of your emails',
    keywords: [
      'email settings',
      'sender name',
      'from email',
      'email branding',
      'email footer',
      'email logo',
    ],
    route: '/settings/email-configuration',
    steps: [
      'Go to Settings → Email (/settings/email-configuration).',
      'Under "Sender details", enter the Display name and the From email.',
      'Under Branding, upload your Logo and set the Brand colour.',
      'Under Footer, enter the Company address, an optional tagline and your social links (X, Facebook, Instagram, YouTube), check the preview and save.',
    ],
    gotchas:
      'These are used on your campaigns and the emails customers get from your store.',
    mobile: { available: false },
  },
  {
    id: 'quote_branding',
    title: 'Brand your quotes (banner, extra payment option, footer note)',
    keywords: [
      'quote branding',
      'quote design',
      'quote banner',
      'quote footer',
      'quote pdf',
    ],
    route: '/settings/quote-branding',
    steps: [
      'Go to Settings → Quote branding (/settings/quote-branding).',
      'Upload a Banner image for the top of your quotes.',
      'Optionally add a "Secondary payment method" (a label and value, e.g. International payment and your PayPal), and a Footer note such as a tax disclaimer.',
      'Save.',
    ],
    gotchas: 'Invoices are branded separately, in Settings → Invoice template.',
    mobile: { available: false },
  },
  // ── Stock movements and colours, verified 2026-11-17 ────────────────
  {
    id: 'stock_movements',
    title: 'See every stock change (Stock Movements)',
    keywords: [
      'stock movements',
      'stock history',
      'where did my stock go',
      'inventory log',
      'stock ledger',
      'who changed stock',
    ],
    route: '/inventory/movements',
    steps: [
      'Go to Inventory → Stock Movements (/inventory/movements).',
      'Use the tabs to narrow it: Deductions (sold or sent), Reservations and Releases (held for orders, then let go), Transfers and Adjustments.',
      'Each row shows when it happened and how Available and Reserved changed. Search the notes to find one.',
    ],
    gotchas:
      "The list is a record and can't be edited: to fix a count, adjust the stock on the Inventory page. For totals over a period, the Stock Movements and Stock Period Summary reports export it.",
    mobile: {
      steps: ['In the app, open More → Stock → Stock history.'],
      gotchas: null,
    },
  },
  {
    id: 'product_colours',
    title: 'Set up colour swatches for your products',
    keywords: [
      'colours',
      'colors',
      'colour swatch',
      'color swatch',
      'shade',
      'product colours',
    ],
    route: '/collections',
    steps: [
      'Go to Products → Collections & Colours (/collections) and open the Colours tab.',
      'Click "Add colour", give it a Name (e.g. Bordeaux), pick the shade and check the Preview, then Save.',
      "On a product with a colour option, pick each value's colour from your palette, so the storefront shows the real shade.",
    ],
    gotchas: 'Editing a colour changes it everywhere it is used.',
    mobile: { available: false },
  },
];
