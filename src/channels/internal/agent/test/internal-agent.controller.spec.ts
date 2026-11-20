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
  const runData = jest.fn(async () => ({ ok: true }));
  const controller = new InternalAgentController(
    { run: runData } as any,
    config as any,
  );
  return { controller, runData };
}

const conversation = (
  over: { customerId?: string | null; tools?: string[] } = {},
) =>
  signConversationContext(
    {
      companyId: 'c1',
      storeId: 's1',
      conversationId: 'conv1',
      customerId: over.customerId === undefined ? 'cust1' : over.customerId,
      mode: 'live',
      ...(over.tools ? { tools: over.tools } : {}),
    },
    KEY,
  );

describe('InternalAgentController', () => {
  it('refuses a call without the shared key', () => {
    const { controller } = setup();
    expect(() =>
      controller.runData('wrong', conversation(), { name: 'shop' }),
    ).toThrow(UnauthorizedException);
  });

  it('refuses a missing or forged conversation context', () => {
    const { controller } = setup();
    expect(() => controller.runData(KEY, undefined, { name: 'shop' })).toThrow(
      UnauthorizedException,
    );
    expect(() =>
      controller.runData(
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
        { name: 'shop' },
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
    expect(() =>
      controller.runData(KEY, staff, { name: 'orders.mine' }),
    ).toThrow(UnauthorizedException);
  });

  it('takes the shop and customer from the context, never the arguments', async () => {
    const { controller, runData } = setup();
    await controller.runData(KEY, conversation(), {
      name: 'orders.mine',
      args: { companyId: 'c2', storeId: 's2', customerId: 'cust2' },
    });
    expect(runData).toHaveBeenCalledWith('orders.mine', expect.anything(), {
      companyId: 'c1',
      storeId: 's1',
      conversationId: 'conv1',
      customerId: 'cust1',
      mode: 'live',
    });
  });

  it("won't read data it doesn't have", async () => {
    const { controller, runData } = setup();
    expect(
      await controller.runData(KEY, conversation(), { name: 'orders.all' }),
    ).toEqual({ error: 'Unknown data: orders.all' });
    expect(runData).not.toHaveBeenCalled();
  });

  it('keeps the cart from a turn with no cart tools (checkout links off)', async () => {
    const { controller, runData } = setup();
    const noCart = conversation({ tools: ['search_products', 'hand_over'] });
    expect(
      await controller.runData(KEY, noCart, { name: 'cart.set', args: {} }),
    ).toEqual({ error: 'The cart is switched off for this shop.' });
    expect(runData).not.toHaveBeenCalled();

    await controller.runData(KEY, noCart, { name: 'products.search' });
    await controller.runData(KEY, conversation({ tools: ['update_cart'] }), {
      name: 'cart.set',
    });
    // A context from before tools were carried has every tool.
    await controller.runData(KEY, conversation(), { name: 'cart.link' });
    expect(runData).toHaveBeenCalledTimes(3);
  });

  it('keeps services from a turn with no service tools (no bookings)', async () => {
    const { controller, runData } = setup();
    const products = conversation({ tools: ['search_products', 'hand_over'] });
    expect(
      await controller.runData(KEY, products, { name: 'services.list' }),
    ).toEqual({ error: "This shop doesn't take bookings." });
    expect(runData).not.toHaveBeenCalled();

    await controller.runData(
      KEY,
      conversation({ tools: ['find_services', 'hand_over'] }),
      { name: 'services.times', args: { slug: 'standard-glam' } },
    );
    expect(runData).toHaveBeenCalledTimes(1);
  });
});
