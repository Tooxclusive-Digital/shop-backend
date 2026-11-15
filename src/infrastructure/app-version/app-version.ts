import { AsyncLocalStorage } from 'node:async_hooks';

/**
 * Telling the clients apart. Browsers (the admin, and the app's web demo)
 * always send a User-Agent with "Mozilla/"; the phone apps' requests come
 * from okhttp or CFNetwork and don't. Since 2.0.0 the Expo admin app also
 * sends its version as X-App-Version on every request
 * (docs/app-next-release/plan.md, Phase 0). 1.1.1 and earlier don't, and
 * nor does the POS app.
 *
 * The version is async-local, like the audit and demo contexts: the checks
 * that need it sit behind ~25 call sites that already pass the User-Agent
 * along, and threading a second header through all of them would be a big
 * change for a switch that goes once 1.1.1 has left the phones.
 * AppVersionInterceptor sets it for every request that sends one.
 */
export const APP_VERSION_HEADER = 'x-app-version';

type AppVersionContext = { appVersion: string };

const storage = new AsyncLocalStorage<AppVersionContext>();

export function runWithAppVersion<T>(appVersion: string, fn: () => T): T {
  return storage.run({ appVersion }, fn);
}

/** The X-App-Version the current request came with, if any. */
export function requestAppVersion(): string | undefined {
  return storage.getStore()?.appVersion;
}

/** The admin in a browser, or the app's web demo. */
export function isBrowser(userAgent: string | undefined): boolean {
  return !!userAgent?.includes('Mozilla/');
}

/**
 * An app that doesn't say its version: the Expo admin app up to 1.1.1, and
 * the POS app. They keep the stand-ins made for 1.1.1:
 *  - an order's customer put into its address (customerAsAppAddress);
 *  - only the plugins 1.1.1 can show (pluginsForClient);
 *  - no location checks (LocationAccessService, orderScope, the transfer
 *    store check), since 1.1.1 can't show the refusal.
 * 2.0.0 and later are treated as the admin is. Give the POS app the header
 * only once it can show a location refusal. Delete this with the stand-ins
 * once phones on 1.1.1 have updated.
 */
export function isLegacyApp(
  userAgent: string | undefined,
  appVersion: string | undefined = requestAppVersion(),
): boolean {
  return !isBrowser(userAgent) && !appVersion;
}
