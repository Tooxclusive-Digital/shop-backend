/// <reference types="jest" />
import { UnauthorizedException } from '@nestjs/common';
import { InternalAgentController } from '../internal-agent.controller';
import { signConversationContext } from 'src/infrastructure/ai-service/conversation-context';
import { signTurnContext } from 'src/infrastructure/ai-service/turn-context';

const KEY = 'shared-key';
const config = {
  get: (k: string) => (k === 'AI_SERVICE_KEY' ? KEY : undefined),
};

function setup() {
  const runTool = jest.fn(async () => ({ ok: true }));
  const runData = jest.fn(async () => ({ ok: true }));
  const controller = new InternalAgentController(
    { runTool } as any,
    { run: runData } as any,
    config as any,
  );
  return { controller, runTool, runData };
}

const conversation = (customerId: string | null = 'cust1') =>
  signConversationContext(
    {
      companyId: 'c1',
      storeId: 's1',
      conversationId: 'conv1',
      customerId,
      mode: 'try',
    },
    KEY,
  );

describe('InternalAgentController', () => {
  it('refuses a call without the shared key', () => {
    const { controller } = setup();
    expect(() =>
      controller.run('wrong', conversation(), { name: 'get_store_info' }),
    ).toThrow(UnauthorizedException);
  });

  it('refuses a missing or forged conversation context', () => {
    const { controller } = setup();
    expect(() =>
      controller.run(KEY, undefined, { name: 'get_store_info' }),
    ).toThrow(UnauthorizedException);
    expect(() =>
      controller.run(
        KEY,
        signConversationContext(
          {
            companyId: 'c1',
            storeId: 's1',
            conversationId: 'conv1',
            customerId: null,
            mode: 'try',
          },
          'not-the-key',
        ),
        { name: 'get_store_info' },
      ),
    ).toThrow(UnauthorizedException);
  });

  it("refuses a staff member's AI Assistant context", () => {
    const { controller } = setup();
    const staff = signTurnContext(
      {
        companyId: 'c1',
        storeId: 's1',
        userId: 'u1',
        channel: 'web',
        permissions: ['orders.read', 'customers.read'],
      },
      KEY,
    );
    expect(() => controller.run(KEY, staff, { name: 'get_my_orders' })).toThrow(
      UnauthorizedException,
    );
  });

  it('takes the shop and customer from the context, never the arguments', async () => {
    const { controller, runTool } = setup();
    await controller.run(KEY, conversation('cust1'), {
      name: 'get_my_orders',
      args: { companyId: 'c2', storeId: 's2', customerId: 'cust2' },
    });
    expect(runTool).toHaveBeenCalledWith('get_my_orders', expect.anything(), {
      companyId: 'c1',
      storeId: 's1',
      conversationId: 'conv1',
      customerId: 'cust1',
      mode: 'try',
    });
  });

  it("won't run a tool the agent doesn't have", async () => {
    const { controller, runTool } = setup();
    const result = await controller.run(KEY, conversation(), {
      name: 'get_top_customers',
    });
    expect(result).toEqual({ error: 'Unknown tool: get_top_customers' });
    expect(runTool).not.toHaveBeenCalled();
  });

  it("won't run a cart tool when the turn was given none (checkout links off)", async () => {
    const { controller, runTool } = setup();
    const noCart = signConversationContext(
      {
        companyId: 'c1',
        storeId: 's1',
        conversationId: 'conv1',
        customerId: null,
        mode: 'live',
        tools: ['search_products', 'get_product', 'hand_over'],
      },
      KEY,
    );
    const result = await controller.run(KEY, noCart, {
      name: 'update_cart',
      args: {},
    });
    expect(result).toEqual({
      error: 'update_cart is switched off for this shop.',
    });
    expect(runTool).not.toHaveBeenCalled();

    await controller.run(KEY, noCart, { name: 'get_product', args: {} });
    expect(runTool).toHaveBeenCalledTimes(1);
  });

  describe("data for shop-ai's own tools", () => {
    const withTools = (tools?: string[]) =>
      signConversationContext(
        {
          companyId: 'c1',
          storeId: 's1',
          conversationId: 'conv1',
          customerId: 'cust1',
          mode: 'live',
          ...(tools ? { tools } : {}),
        },
        KEY,
      );

    it('has the same locks as the tools', () => {
      const { controller } = setup();
      expect(() =>
        controller.runData('wrong', withTools(), { name: 'shop' }),
      ).toThrow(UnauthorizedException);
      expect(() =>
        controller.runData(KEY, undefined, { name: 'shop' }),
      ).toThrow(UnauthorizedException);
    });

    it('takes the shop and customer from the context, never the arguments', async () => {
      const { controller, runData } = setup();
      await controller.runData(KEY, withTools(), {
        name: 'orders.mine',
        args: { customerId: 'cust2' },
      });
      expect(runData).toHaveBeenCalledWith(
        'orders.mine',
        { customerId: 'cust2' },
        {
          companyId: 'c1',
          storeId: 's1',
          conversationId: 'conv1',
          customerId: 'cust1',
          mode: 'live',
        },
      );
    });

    it("won't read data it doesn't have", async () => {
      const { controller, runData } = setup();
      expect(
        await controller.runData(KEY, withTools(), { name: 'orders.all' }),
      ).toEqual({ error: 'Unknown data: orders.all' });
      expect(runData).not.toHaveBeenCalled();
    });

    it('keeps the cart from a turn with no cart tools (checkout links off)', async () => {
      const { controller, runData } = setup();
      const noCart = withTools(['search_products', 'hand_over']);
      expect(
        await controller.runData(KEY, noCart, { name: 'cart.set', args: {} }),
      ).toEqual({ error: 'The cart is switched off for this shop.' });
      expect(runData).not.toHaveBeenCalled();

      await controller.runData(KEY, noCart, { name: 'products.search' });
      await controller.runData(KEY, withTools(['update_cart']), {
        name: 'cart.set',
      });
      // A context from before tools were carried has every tool.
      await controller.runData(KEY, withTools(), { name: 'cart.link' });
      expect(runData).toHaveBeenCalledTimes(3);
    });
  });

  it('runs any of its tools for a context signed before tools were carried', async () => {
    const { controller, runTool } = setup();
    await controller.run(KEY, conversation(), {
      name: 'update_cart',
      args: {},
    });
    expect(runTool).toHaveBeenCalledWith('update_cart', {}, expect.anything());
  });
});
