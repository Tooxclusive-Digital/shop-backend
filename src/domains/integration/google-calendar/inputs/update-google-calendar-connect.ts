export interface UpdateGoogleCalendarConnectionInput {
  refreshToken?: string;
  googleAccountEmail?: string | null;
  googleCalendarId?: string;
  accessToken?: string | null;
  accessTokenExpiresAt?: Date | null;
  isActive?: boolean;
  lastError?: string | null;
}
