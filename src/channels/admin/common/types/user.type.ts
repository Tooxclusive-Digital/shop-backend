export type User = {
  id: string;
  username: string;
  email: string;
  password: string;
  // Actual company role name (e.g. 'owner', 'manager', 'accountant', ...) —
  // an open set defined by DefaultRolePermissions + any custom roles, not a
  // fixed union.
  role: string;
  companyId: string;
  permissions: string[];
  firstName: string;
  lastName: string;
  /**
   * Set by PrimaryGuard only when this request is a support operator
   * acting inside the merchant's account. Absent for a merchant acting as
   * themselves — the ordinary case.
   */
  impersonatedBy?: string;
};

export type JwtType = {
  sub: string;
  email: string;
  iat: number;
  exp: number;
};
