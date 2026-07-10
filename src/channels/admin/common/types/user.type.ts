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
};

export type JwtType = {
  sub: string;
  email: string;
  iat: number;
  exp: number;
};
