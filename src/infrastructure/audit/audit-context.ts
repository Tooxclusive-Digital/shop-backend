import { AsyncLocalStorage } from 'node:async_hooks';

type AuditContext = { handled: boolean };

/**
 * Tracks whether the current request already wrote an audit row.
 *
 * The route interceptor records every mutation so nothing goes unlogged, but
 * ~40 services log their own changes with far more detail — the entity, its
 * id, and the fields that changed. Both firing leaves an owner reading two
 * rows for one change, the useful one beside a bare "POST /api/taxes/:taxId".
 *
 * Async-local rather than a parameter because those services log from 142
 * call sites, most of which never see the request object. Threading it
 * through all of them to carry one boolean would be a large change for a
 * small signal.
 */
const storage = new AsyncLocalStorage<AuditContext>();

export function createAuditContext(): AuditContext {
  return { handled: false };
}

/**
 * Runs `fn` inside the given audit context.
 *
 * The context is created by the caller rather than here because an
 * interceptor's callbacks fire after the async scope has exited — reading
 * the store from inside `tap` would find nothing, so it needs the reference
 * in hand before the handler runs.
 */
export function runWithAuditContext<T>(context: AuditContext, fn: () => T): T {
  return storage.run(context, fn);
}

/** Called by AuditLogService whenever a row is written. */
export function markAuditHandled(): void {
  const ctx = storage.getStore();
  if (ctx) ctx.handled = true;
}

/** True when something in this request already wrote an audit row. */
export function wasAuditHandled(): boolean {
  return storage.getStore()?.handled ?? false;
}
