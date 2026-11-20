import { AGENT_SELLING_DEFAULTS } from '../input/agent-settings.type';
import {
  allowedAgentTools,
  CART_TOOLS,
  PRODUCT_TOOLS,
  SERVICE_TOOLS,
} from '../agent-tool-names';

const on = { selling: { ...AGENT_SELLING_DEFAULTS, checkoutLinks: true } };
const off = { selling: { ...AGENT_SELLING_DEFAULTS, checkoutLinks: false } };

describe('allowedAgentTools', () => {
  it('gives a product store the product tools, not the services', () => {
    const tools = allowedAgentTools(on, { products: true, services: false });
    for (const t of PRODUCT_TOOLS) expect(tools).toContain(t);
    for (const t of SERVICE_TOOLS) expect(tools).not.toContain(t);
    expect(tools).toContain('hand_over');
  });

  it('gives a bookings-only store the services and nothing about stock', () => {
    const tools = allowedAgentTools(on, { products: false, services: true });
    for (const t of SERVICE_TOOLS) expect(tools).toContain(t);
    for (const t of PRODUCT_TOOLS) expect(tools).not.toContain(t);
    // The shop's details, orders and a person stay.
    expect(tools).toEqual(
      expect.arrayContaining(['get_store_info', 'get_my_orders', 'hand_over']),
    );
  });

  it('gives a store selling both everything', () => {
    const tools = allowedAgentTools(on, { products: true, services: true });
    for (const t of [...PRODUCT_TOOLS, ...SERVICE_TOOLS]) {
      expect(tools).toContain(t);
    }
  });

  it('keeps the product tools for a store with nothing yet', () => {
    const tools = allowedAgentTools(on, { products: false, services: false });
    expect(tools).toContain('search_products');
    for (const t of SERVICE_TOOLS) expect(tools).not.toContain(t);
  });

  it('drops the cart with checkout links off, and keeps services', () => {
    const tools = allowedAgentTools(off, { products: true, services: true });
    for (const t of CART_TOOLS) expect(tools).not.toContain(t);
    expect(tools).toContain('search_products');
    expect(tools).toContain('find_services');
  });

  it('defaults to a product store', () => {
    expect(allowedAgentTools(on)).toEqual(
      allowedAgentTools(on, { products: true, services: false }),
    );
  });
});
