import { AccountantPermissions } from './accountant.permissions';
import { InventoryManagerPermissions } from './inventory-manager.permission';
import { LogisticsOfficerPermissions } from './logistics-officer.permissions';
import { ManagerPermissions } from './manager.permissions';
import { MarketingPermissions } from './marketing.permissions';
import { OwnerPermissions } from './owner.permissions';
import { SalesPermissions } from './sales.permissions';
import { SalesLeadPermissions } from './sales-lead.permissions';
import { StaffPermissions } from './staff.permissions';
import { SupportPermissions } from './support.permissions';
import { WarehouseStaffPermissions } from './warehouse-staff.permissions';

export const DefaultRolePermissions: Record<string, string[]> = {
  owner: OwnerPermissions,
  manager: ManagerPermissions,
  marketing: MarketingPermissions,
  sales: SalesPermissions,
  sales_lead: SalesLeadPermissions,
  staff: StaffPermissions,
  support: SupportPermissions,
  warehouse_staff: WarehouseStaffPermissions,
  inventory_manager: InventoryManagerPermissions,
  accountant: AccountantPermissions,
  logistics_officer: LogisticsOfficerPermissions,
};
