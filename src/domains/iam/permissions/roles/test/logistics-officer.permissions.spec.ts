/// <reference types="jest" />
import { PermissionKeys } from '../../permission-keys';
import { DefaultRolePermissions } from '../index';
import { LogisticsOfficerPermissions } from '../logistics-officer.permissions';

describe('Logistics Officer role', () => {
  it('is a default role, so new companies get it', () => {
    expect(DefaultRolePermissions.logistics_officer).toBe(
      LogisticsOfficerPermissions,
    );
  });

  it('runs deliveries and nothing else', () => {
    expect([...LogisticsOfficerPermissions].sort()).toEqual(
      [
        'deliveries.read',
        'deliveries.take',
        'deliveries.manage',
        'stores.read',
      ].sort(),
    );
  });

  it('works at its own locations, not every one', () => {
    expect(LogisticsOfficerPermissions).not.toContain('locations.all');
  });

  it('cannot read orders: delivery endpoints give it what it needs', () => {
    expect(LogisticsOfficerPermissions).not.toContain('orders.read');
  });

  it('uses only real permission keys', () => {
    for (const key of LogisticsOfficerPermissions) {
      expect(PermissionKeys).toContain(key);
    }
  });

  it('Warehouse Staff can take deliveries; managers and owners can run them', () => {
    expect(DefaultRolePermissions.warehouse_staff).toEqual(
      expect.arrayContaining(['deliveries.read', 'deliveries.take']),
    );
    expect(DefaultRolePermissions.warehouse_staff).not.toContain(
      'deliveries.manage',
    );
    for (const role of ['manager', 'owner']) {
      expect(DefaultRolePermissions[role]).toEqual(
        expect.arrayContaining([
          'deliveries.read',
          'deliveries.take',
          'deliveries.manage',
        ]),
      );
    }
  });
});
