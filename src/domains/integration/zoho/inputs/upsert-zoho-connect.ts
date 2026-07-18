export interface UpsertZohoConnectionInput {
  refreshToken: string;
  region?: string; // "com" | "eu" | "in" | ...
  zohoOrganizationId?: string | null;
  zohoOrganizationName?: string | null;
  accessToken?: string | null;
  accessTokenExpiresAt?: Date | null;
  isActive?: boolean;
}
