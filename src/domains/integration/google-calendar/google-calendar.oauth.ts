// src/domains/integration/google-calendar/google-calendar.oauth.ts
//
// Reuses the same Google Cloud OAuth app (GOOGLE_CLIENT_ID/SECRET) already
// used for "Sign in with Google" elsewhere in this codebase — neither of
// those existing flows requests offline access or persists a refresh
// token, so this scope/consent request is additive, not a replacement.
// The calendar.events scope must be enabled on that OAuth app's consent
// screen in Google Cloud Console before this will work (manual step, not
// code).
export const GOOGLE_CALENDAR_SCOPES =
  'https://www.googleapis.com/auth/calendar.events';

const GOOGLE_ACCOUNTS_BASE = 'https://accounts.google.com';
const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const GOOGLE_API_BASE = 'https://www.googleapis.com';

export function getGoogleTokenUrl() {
  return GOOGLE_TOKEN_URL;
}

export function getGoogleCalendarApiBase() {
  return `${GOOGLE_API_BASE}/calendar/v3`;
}

export function buildGoogleAuthUrl(params: {
  clientId: string;
  redirectUri: string;
  state: string;
  scopes?: string;
}) {
  const { clientId, redirectUri, state, scopes } = params;

  const url = new URL(`${GOOGLE_ACCOUNTS_BASE}/o/oauth2/v2/auth`);
  url.searchParams.set('scope', scopes ?? GOOGLE_CALENDAR_SCOPES);
  url.searchParams.set('client_id', clientId);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('access_type', 'offline'); // refresh_token
  url.searchParams.set('prompt', 'consent'); // ensure refresh token on re-auth
  url.searchParams.set('redirect_uri', redirectUri);
  url.searchParams.set('state', state);

  return url.toString();
}
