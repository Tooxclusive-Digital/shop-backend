export const AUDIT_META_KEY = 'audit_meta';

/**
 * Marks a route as already audited elsewhere, or not worth auditing.
 *
 * Two cases: a service that already calls logAction with better detail than
 * the interceptor can derive, which would otherwise produce two rows for one
 * change; and routes that mutate without changing anything an owner cares
 * about — realtime auth handshakes, token refreshes and the like.
 */
export const SKIP_AUDIT_KEY = 'audit_skip';
