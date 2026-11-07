/// <reference types="jest" />
import { PermissionKeys } from '../../permission-keys';
import { DefaultRolePermissions } from '../index';
import { ManagerPermissions } from '../manager.permissions';
import { SalesPermissions } from '../sales.permissions';
import { SalesLeadPermissions } from '../sales-lead.permissions';

describe('Sales Lead role', () => {
  const added = SalesLeadPermissions.filter(
    (key) => !(SalesPermissions as readonly string[]).includes(key),
  );

  it('is a default role, so new companies get it', () => {
    expect(DefaultRolePermissions.sales_lead).toBe(SalesLeadPermissions);
  });

  it('can do everything Sales can', () => {
    expect(SalesLeadPermissions).toEqual(
      expect.arrayContaining([...SalesPermissions]),
    );
  });

  it('only adds access to read', () => {
    expect(added.length).toBeGreaterThan(0);
    for (const key of added) {
      expect(key).toMatch(/\.read(_all)?$/);
    }
  });

  it('adds nothing a Manager lacks', () => {
    expect(ManagerPermissions).toEqual(expect.arrayContaining(added));
  });

  it('uses real permission keys', () => {
    expect(PermissionKeys).toEqual(expect.arrayContaining(added));
  });
});
