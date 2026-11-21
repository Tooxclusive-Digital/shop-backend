// The records tools reach payment links, which use nanoid (ESM).
jest.mock('nanoid', () => ({ nanoid: () => 'testref1' }));

/// <reference types="jest" />
import {
  ASSISTANT_TOOL_NAMES,
  allowedToolsFor,
  canUseTool,
} from '../services/assistant-tool-access';

describe('assistant tool access: changes', () => {
  it('offers a change only with every permission its page needs', () => {
    expect(canUseTool('propose_price_change', ['products.update'])).toBe(true);
    expect(canUseTool('propose_price_change', ['products.read'])).toBe(false);
    // The Inventory page's adjust needs both.
    expect(
      canUseTool('propose_stock_adjustment', ['inventory.items.update']),
    ).toBe(false);
    expect(
      canUseTool('propose_stock_adjustment', [
        'inventory.items.update',
        'inventory.adjust',
      ]),
    ).toBe(true);
  });

  it('creating a product needs products.create, as the Products page does', () => {
    expect(canUseTool('propose_create_product', ['products.update'])).toBe(
      false,
    );
    expect(canUseTool('propose_create_product', ['products.create'])).toBe(
      true,
    );
    expect(canUseTool('propose_add_variant', ['products.update'])).toBe(true);
  });

  it("orders, customers and quotes need their pages' permissions", () => {
    expect(canUseTool('propose_record_payment', ['orders.read'])).toBe(false);
    expect(canUseTool('propose_record_payment', ['orders.update'])).toBe(true);
    expect(canUseTool('propose_create_order', ['orders.update'])).toBe(false);
    expect(canUseTool('propose_create_order', ['orders.manual.create'])).toBe(
      true,
    );
    expect(canUseTool('propose_create_customer', ['customers.update'])).toBe(
      false,
    );
    expect(canUseTool('propose_convert_quote', ['quotes.update'])).toBe(true);
  });

  it('lists the changes after the reading tools, which "limited" is measured on', () => {
    const allowed = allowedToolsFor(['products.update', 'products.read']);
    expect(allowed).toContain('propose_price_change');
    expect(allowed).toContain('propose_product_copy');
    expect(allowed).not.toContain('propose_stock_adjustment');
    expect(ASSISTANT_TOOL_NAMES).not.toContain('propose_price_change');
    expect(allowed.indexOf('propose_price_change')).toBeGreaterThan(
      allowed.indexOf('get_products'),
    );
  });
});
