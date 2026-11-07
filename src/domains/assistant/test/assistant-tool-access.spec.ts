/// <reference types="jest" />
import { DefaultRolePermissions } from 'src/domains/iam/permissions/roles';
import {
  canUseTool,
  toolsFor,
} from 'src/domains/assistant/services/assistant-tool-access';
import { ASSISTANT_TOOL_SCHEMAS } from 'src/domains/assistant/services/assistant-tools.service';

const toolNames = (permissions: string[]) =>
  toolsFor(permissions).map((tool) =>
    tool.type === 'function' ? tool.function.name : '',
  );

const SALES_FIGURES = [
  'get_store_overview',
  'get_sales_summary',
  'get_fulfillment_stats',
  'get_top_customers',
  'get_new_vs_returning_customers',
  'get_orders_by_channel',
];

describe('Zuri tool access', () => {
  it('gives an Owner every tool, so no tool is missing an entry', () => {
    expect(toolNames(DefaultRolePermissions.owner)).toHaveLength(
      ASSISTANT_TOOL_SCHEMAS.length,
    );
  });

  it('refuses a tool nobody has listed', () => {
    expect(canUseTool('get_everything', DefaultRolePermissions.owner)).toBe(
      false,
    );
  });

  it.each(['sales', 'staff', 'support', 'marketing', 'warehouse_staff'])(
    'keeps sales figures from %s',
    (role) => {
      const tools = toolNames(DefaultRolePermissions[role]);
      for (const figure of SALES_FIGURES) {
        expect(tools).not.toContain(figure);
      }
    },
  );

  it.each(Object.keys(DefaultRolePermissions))(
    'always lets %s ask how to do something',
    (role) => {
      expect(toolNames(DefaultRolePermissions[role])).toContain(
        'get_how_to_guide',
      );
    },
  );

  it('still answers Sales about their own work', () => {
    expect(toolNames(DefaultRolePermissions.sales)).toEqual(
      expect.arrayContaining([
        'get_recent_orders',
        'get_recent_payments',
        'get_invoices',
        'get_products',
        'get_stock_by_sku',
      ]),
    );
  });

  it('gives Sales Lead the sales figures', () => {
    expect(toolNames(DefaultRolePermissions.sales_lead)).toEqual(
      expect.arrayContaining(SALES_FIGURES),
    );
  });

  it('keeps the company bill to those who can see it', () => {
    expect(toolNames(DefaultRolePermissions.accountant)).toContain(
      'get_billing_summary',
    );
    expect(toolNames(DefaultRolePermissions.manager)).not.toContain(
      'get_billing_summary',
    );
  });
});
