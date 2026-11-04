export interface InviteUserInput {
  email: string;
  name: string;

  // Assign existing role
  companyRoleId?: string;
  roleName?: string;

  // Or create a role during invite
  createRole?: boolean;
  baseRoleId?: string; // optional template
  permissionIds?: string[]; // required if creating

  storeIds?: string[];

  // Where they'll work; their stores are added to storeIds.
  locationIds?: string[];
  homeLocationId?: string;
}

export interface AcceptInviteInput {
  token: string;
}
