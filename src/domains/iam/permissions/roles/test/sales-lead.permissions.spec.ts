/// <reference types="jest" />
import { PermissionKeys } from '../../permission-keys';
import { DefaultRolePermissions } from '../index';
import { ManagerPermissions } from '../manager.permissions';
import { SalesPermissions } from '../sales.permissions';
import { SalesLeadPermissions } from '../sales-lead.permissions';
import { WarehouseStaffPermissions } from '../warehouse-staff.permissions';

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

  // Two writes, both about stock for their own shop (docs/transfers/
  // plan.md): asking for it, and counting it in when it arrives.
  const TRANSFER_STEPS = [
    'inventory.transfers.request',
    'inventory.transfers.receive',
  ];

  it('only adds access to read, and the two transfer steps for their shop', () => {
    expect(added.length).toBeGreaterThan(0);
    for (const key of added.filter((k) => !TRANSFER_STEPS.includes(k))) {
      expect(key).toMatch(/\.read(_all)?$/);
    }
    expect(added).toEqual(expect.arrayContaining(TRANSFER_STEPS));
  });

  it('adds nothing a Manager lacks, except asking for stock', () => {
    // Requests come only from Sales Leads; a manager accepts or declines.
    expect(ManagerPermissions).toEqual(
      expect.arrayContaining(
        added.filter((k) => k !== 'inventory.transfers.request'),
      ),
    );
    expect(ManagerPermissions).not.toContain('inventory.transfers.request');
  });

  it('uses real permission keys', () => {
    expect(PermissionKeys).toEqual(expect.arrayContaining(added));
  });
});

describe('Warehouse Staff role', () => {
  it('can open Dispatches, which is how they fulfil orders', () => {
    expect(WarehouseStaffPermissions).toContain('inventory.dispatches.read');
  });

  it('fulfils through dispatches, without general order editing', () => {
    expect(WarehouseStaffPermissions).toContain('fulfillment.manage');
    expect(WarehouseStaffPermissions).not.toContain('orders.update');
  });
});
