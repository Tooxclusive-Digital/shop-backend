/**
 * What the public demo locks, in one place (docs/demo/plan.md). A visitor
 * uses the real admin, so these are checked on the way in by
 * DemoInterceptor and refused with a friendly 403.
 *
 * Paths are as the API sees them, without the /api prefix. Reads (GET) are
 * never locked: looking at a settings page is part of the tour.
 */
type LockedRule = { methods: string[]; path: RegExp; what: string };

const WRITE = ['POST', 'PUT', 'PATCH', 'DELETE'];

export const DEMO_LOCKED: LockedRule[] = [
  // Money and the plan
  { methods: WRITE, path: /^\/subscriptions(\/|$)/, what: 'Plans and billing' },
  {
    methods: WRITE,
    path: /^\/billing\/bank-accounts(\/|$)/,
    what: 'Bank accounts',
  },
  { methods: WRITE, path: /^\/payouts(\/|$)/, what: 'Payouts' },
  { methods: WRITE, path: /^\/wallet(\/|$)/, what: 'The wallet' },
  {
    methods: WRITE,
    path: /^\/payments\/admin\/stores\/(paystack-subaccount|payment-methods\/gateway)/,
    what: 'Payment provider accounts',
  },

  // The team and the login
  {
    methods: WRITE,
    path: /^\/auth\/(invite|invite-user|edit-user-role\/[^/]+|[^/]+\/remove|[^/]+\/restore|account|profile|password-reset|reset-password|invite-password-reset)$/,
    what: 'The team and your login',
  },
  { methods: WRITE, path: /^\/api-keys(\/|$)/, what: 'API keys' },
  {
    methods: WRITE,
    path: /^\/account\/support-access(\/|$)/,
    what: 'Support access',
  },

  // Stores and addresses: a visitor mustn't claim a name on
  // *.salescenta.com (jumia.salescenta.com), or delete the demo store.
  { methods: ['POST'], path: /^\/stores\/?$/, what: 'Adding stores' },
  {
    methods: ['DELETE'],
    path: /^\/stores\/[^/]+$/,
    what: 'Deleting the store',
  },
  {
    methods: WRITE,
    path: /^\/stores\/[^/]+\/domains$/,
    what: 'Store addresses',
  },

  // Connections to other services, and sending as your own domain
  { methods: WRITE, path: /^\/integrations\//, what: 'Integrations' },
  { methods: WRITE, path: /^\/quotes\/[^/]+\/send-to-zoho$/, what: 'Zoho' },
  {
    methods: ['POST'],
    path: /^\/campaigns\/[^/]+\/(send|test|schedule)$/,
    what: 'Sending campaigns',
  },
  {
    methods: WRITE,
    path: /^\/campaigns\/email-sender-config/,
    what: 'Email sending settings',
  },
];

/** The rule a request breaks, or null when the demo allows it. */
export function demoLockFor(
  method: string,
  path: string,
  body?: unknown,
): { what: string } | null {
  const m = method.toUpperCase();
  const p = path.split('?')[0].replace(/^\/api(?=\/)/, '');
  const rule = DEMO_LOCKED.find((r) => r.methods.includes(m) && r.path.test(p));
  if (rule) return { what: rule.what };

  // Company settings stay open (exploring them is part of the tour),
  // except security: turning on 2FA would email codes to nobody and lock
  // every visitor out.
  // The setter takes one { key, value } (company-settings.controller.ts).
  if (m !== 'GET' && /^\/company-settings\/?$/.test(p)) {
    const key = (body as { key?: unknown } | undefined)?.key;
    if (typeof key === 'string' && key.startsWith('security.')) {
      return { what: 'Security settings' };
    }
  }
  return null;
}

/**
 * Addresses that belong to the demo's made-up people, so mail to them is
 * dropped even from a background job: the demo login, and the reserved
 * test domains its customers use (RFC 2606).
 */
export const DEMO_OWNER_EMAIL = 'demo@salescenta.com';

export function isDemoAddress(email: string): boolean {
  const e = email.trim().toLowerCase().replace(/^.*</, '').replace(/>.*$/, '');
  return (
    e === DEMO_OWNER_EMAIL ||
    /@([a-z0-9-]+\.)*(example\.(com|org|net)|[a-z0-9-]+\.(test|example|invalid))$/.test(
      e,
    )
  );
}

/** Zuri (OpenAI costs money): questions per visitor IP per hour. */
export const DEMO_ZURI_PER_HOUR = 10;
