"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.isAllowedOrigin = isAllowedOrigin;
function matchesAllowedHost(hostname, rule) {
    hostname = hostname.toLowerCase();
    if (rule.startsWith('*.')) {
        const root = rule.slice(2);
        return hostname === root || hostname.endsWith(`.${root}`);
    }
    return hostname === rule;
}
function isAllowedOrigin(origin) {
    try {
        const { hostname } = new URL(origin);
        const host = hostname.toLowerCase();
        const primaryDomain = process.env.PRIMARY_DOMAIN?.toLowerCase();
        const allowLocalhost = process.env.ALLOW_LOCALHOST === 'true';
        const extraAllowed = (process.env.EXTRA_ALLOWED_ORIGINS ?? '')
            .split(',')
            .map((s) => s.trim().toLowerCase())
            .filter(Boolean);
        const isPrimaryDomain = !!primaryDomain &&
            (host === primaryDomain || host.endsWith(`.${primaryDomain}`));
        const isLocalhost = allowLocalhost && (host === 'localhost' || host === '127.0.0.1');
        const isExtraAllowed = extraAllowed.some((rule) => matchesAllowedHost(host, rule));
        return isPrimaryDomain || isLocalhost || isExtraAllowed;
    }
    catch {
        return false;
    }
}
//# sourceMappingURL=is-allowed-origin.js.map