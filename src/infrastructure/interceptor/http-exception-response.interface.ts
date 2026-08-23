interface error {
  message: string;
  code?: string;
  // Any other structured fields the thrown exception carried (e.g.
  // QUOTA_LIMIT's quota/current/limit/currentPlan, PLAN_LIMIT's
  // feature/requiredPlan) — passed through as-is so the frontend can
  // branch on them instead of only ever getting a plain message string.
  [key: string]: unknown;
}

export interface HttpExceptionResponse {
  error: error;
}

export interface CustomHttpExceptionResponse extends HttpExceptionResponse {
  status: string;
}
