import { isStoreDomainHost } from './store-domain-hosts';

function matchesAllowedHost(hostname: string, rule: string): boolean {
  hostname = hostname.toLowerCase();

  if (rule.startsWith('*.')) {
    const root = rule.slice(2);
    return hostname === root || hostname.endsWith(`.${root}`);
  }

  return hostname === rule;
}

// Mirrors the origin-matching rules configured for app.enableCors() in
// main.ts, so handlers that must write CORS headers manually (e.g. a
// manual SSE response written via reply.raw, which bypasses Fastify's
// normal onSend hook where @fastify/cors attaches its headers) stay in
// sync with the app-wide allow-list instead of re-implementing it.
export function isAllowedOrigin(origin: string): boolean {
  try {
    const { hostname } = new URL(origin);
    const host = hostname.toLowerCase();

    const primaryDomain = process.env.PRIMARY_DOMAIN?.toLowerCase();
    const allowLocalhost = process.env.ALLOW_LOCALHOST === 'true';
    const extraAllowed = (process.env.EXTRA_ALLOWED_ORIGINS ?? '')
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);

    const isPrimaryDomain =
      !!primaryDomain &&
      (host === primaryDomain || host.endsWith(`.${primaryDomain}`));

    const isLocalhost =
      allowLocalhost && (host === 'localhost' || host === '127.0.0.1');

    const isExtraAllowed = extraAllowed.some((rule) =>
      matchesAllowedHost(host, rule),
    );

    // A merchant's own domain (lsahome.co), from store_domains — no env
    // change or redeploy when a store gets a custom domain.
    const isStoreDomain = isStoreDomainHost(host);

    return isPrimaryDomain || isLocalhost || isExtraAllowed || isStoreDomain;
  } catch {
    return false;
  }
}
