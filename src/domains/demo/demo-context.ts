import { AsyncLocalStorage } from 'node:async_hooks';

/**
 * Marks the work done for a request from the public demo
 * (docs/demo/plan.md), so the services that reach the outside world
 * (email, SMS, payments) can skip it without every caller passing a flag.
 *
 * Set by DemoInterceptor for any request that resolves to the demo
 * company: an admin request by its owner, or a storefront request on its
 * website. Background jobs don't run inside a request, so they ask
 * DemoPolicyService about the company instead.
 */
type DemoContext = { companyId: string };

const storage = new AsyncLocalStorage<DemoContext>();

export function runInDemo<T>(companyId: string, fn: () => T): T {
  return storage.run({ companyId }, fn);
}

/** True while handling a request for the public demo. */
export function isDemoRequest(): boolean {
  return !!storage.getStore();
}
