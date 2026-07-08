"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.isSubscriptionUsable = isSubscriptionUsable;
const GRACE_PERIOD_MS = 8 * 24 * 60 * 60 * 1000;
function isSubscriptionUsable(sub) {
    if (!sub)
        return false;
    if (['active', 'trialing'].includes(sub.status))
        return true;
    if (!sub.currentPeriodEnd)
        return false;
    return (Date.now() - new Date(sub.currentPeriodEnd).getTime() <= GRACE_PERIOD_MS);
}
//# sourceMappingURL=subscription-status.util.js.map