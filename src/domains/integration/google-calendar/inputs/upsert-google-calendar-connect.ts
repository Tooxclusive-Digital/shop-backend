export interface UpsertGoogleCalendarConnectionInput {
  refreshToken: string;
  googleAccountEmail?: string | null;
  googleCalendarId?: string;
  accessToken?: string | null;
  accessTokenExpiresAt?: Date | null;
  isActive?: boolean;
}
