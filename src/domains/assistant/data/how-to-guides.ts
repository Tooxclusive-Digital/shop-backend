// Static how-to knowledge base for Andrea's get_how_to_guide tool.
//
// This exists because free-generating admin instructions from the model's
// own guess is unreliable and drifts from the real UI as it changes. Each
// entry here was verified against the actual page/feature/form code at the
// time it was written — route, step order, and field labels all come from
// reading the real components, not assumption. When a UI flow in
// admin/src changes, this file needs a matching update or Andrea will start
// giving stale instructions again.
export type HowToGuide = {
  id: string;
  title: string;
  keywords: string[];
  route: string;
  steps: string[];
  gotchas: string | null;
};

export const HOW_TO_GUIDES: HowToGuide[] = [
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
    route: '/sales/orders',
    steps: [
      'Go to Orders (/sales/orders) and click "Create Manual Order".',
      'Pick the sales channel (e.g. WhatsApp, Instagram, manual).',
      'Pick the currency and the inventory location the order ships/is fulfilled from.',
      'Optionally check "Ready to invoice" to skip the draft stage and issue an invoice immediately.',
      'Click "Create Order" — this opens the new order\'s detail page, where items, customer, shipping, and payment are added.',
    ],
    gotchas:
      'Requires at least one inventory location already set up for the store. Choosing a fulfillment model (payment-first vs stock-first) is only available on the Enterprise plan.',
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
      'Only name and type are required. This is a plain list of stock locations — there is no separate "default/origin" flag here (pickup locations and manual orders pick from this same list when choosing where stock comes from).',
  },
  {
    id: 'add_tax_rate',
    title: 'Add or set up a tax rate',
    keywords: [
      'add tax',
      'set up tax',
      'tax rate',
      'vat',
      'tax settings',
    ],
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
      'Submit — this creates a draft order with the quote\'s items and redirects to the new order.',
    ],
    gotchas:
      'Requires a plan with the quotes feature. There is no built-in email/reply feature for quotes — pricing communication happens purely through the line items you add, not a message back to the customer. "Create Order" is disabled once a quote is archived.',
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
  },
  {
    id: 'adjust_stock',
    title: 'Adjust or correct stock quantity',
    keywords: [
      'adjust stock',
      'stock movement',
      'correct inventory',
      'change stock quantity',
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
      'Requires a plan with the dispatch feature. Confirming is irreversible. If there is not enough stock at the origin location, confirmation is blocked until that\'s resolved.',
  },
  {
    id: 'write_blog_post',
    title: 'Write and publish a blog post',
    keywords: [
      'blog post',
      'write blog',
      'publish blog',
      'new blog post',
    ],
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
  },
  {
    id: 'upload_media_file',
    title: 'Upload a file to the media library',
    keywords: [
      'upload file',
      'media library',
      'upload image',
      'files page',
    ],
    route: '/content/files',
    steps: [
      'Go to Files (/content/files) and click "Upload".',
      'Drag and drop an image, or click to browse (one image at a time).',
      'Adjust the auto-filled file name if needed.',
      'Click "Upload".',
    ],
    gotchas:
      'This page only accepts single-image uploads with no folder/tag organization exposed to the merchant — everything uploaded here is grouped the same way internally.',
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
      'There is no color-picker or custom brand color field currently exposed in the UI, even though the schema has room for one. Picking a template and saving branding are two separate actions — selecting a template doesn\'t save by itself.',
  },
  {
    id: 'create_api_key',
    title: 'Create an API key for developers/integrations',
    keywords: [
      'api key',
      'create api key',
      'developer key',
      'webhook key',
    ],
    route: '/settings/developers',
    steps: [
      'Go to API & Webhooks (/settings/developers) and click "Create key".',
      'Enter a Name for the key.',
      'Enter Allowed origins (comma-separated URLs) if you want to restrict which domains can use it.',
      'Click "Create key" — the raw key is shown once with a "Copy" button; copy and store it immediately since it cannot be viewed again.',
    ],
    gotchas:
      'There is no scope-selection step — every key gets the same fixed set of storefront-facing permissions (catalog, cart, checkout, orders, quotes, reviews, mail). The key is always scoped to whichever store is currently active; there is no store picker in the creation form.',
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
  },
];
