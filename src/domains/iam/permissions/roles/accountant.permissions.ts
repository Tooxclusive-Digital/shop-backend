import { ManagerPermissions } from './manager.permissions';

/**
 * Everything a manager can do, plus the company's own billing.
 *
 * Accountant is deliberately a superset of manager rather than a
 * narrower finance role: the person handling the books here also runs
 * the business day to day, and needs to reconcile against orders,
 * inventory and customers rather than only see invoices.
 *
 * What it adds is subscription.* — reading and settling what the company
 * owes us. That is the whole reason the role is distinct: managers run
 * the store, accountants also handle the bill for it.
 */
export const AccountantPermissions = [
  ...ManagerPermissions,

  'subscription.read',
  'subscription.manage',
];
