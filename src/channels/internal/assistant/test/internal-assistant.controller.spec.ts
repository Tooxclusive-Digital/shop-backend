// The records tools reach payment links, which use nanoid (ESM).
jest.mock('nanoid', () => ({ nanoid: () => 'testref1' }));

/// <reference types="jest" />
import { UnauthorizedException } from '@nestjs/common';
import { InternalAssistantController } from '../internal-assistant.controller';
import { signTurnContext } from 'src/infrastructure/ai-service/turn-context';

const KEY = 'shared-key';
const config = {
  get: (k: string) => (k === 'AI_SERVICE_KEY' ? KEY : undefined),
};

function setup() {
  const runTool = jest.fn(async () => [{ id: 'o1' }]);
  const controller = new InternalAssistantController(
    { runTool } as any,
    config as any,
  );
  return { controller, runTool };
}

const turn = (permissions: string[]) =>
  signTurnContext(
    {
      companyId: 'c1',
      storeId: 's1',
      userId: 'u1',
      channel: 'web',
      permissions,
    },
    KEY,
  );

describe('InternalAssistantController', () => {
  it('refuses a call without the shared key', () => {
    const { controller } = setup();
    expect(() =>
      controller.run('wrong', turn([]), { name: 'get_how_to_guide' }),
    ).toThrow(UnauthorizedException);
  });

  it('refuses a missing or forged turn context', () => {
    const { controller } = setup();
    expect(() => controller.run(KEY, undefined, { name: 'x' })).toThrow(
      UnauthorizedException,
    );
    expect(() =>
      controller.run(
        KEY,
        signTurnContext(
          {
            companyId: 'c1',
            storeId: 's1',
            userId: 'u1',
            channel: 'web',
            permissions: [],
          },
          'not-the-key',
        ),
        { name: 'x' },
      ),
    ).toThrow(UnauthorizedException);
  });

  it("answers with an error, not data, for a tool the person's role doesn't include", async () => {
    const { controller, runTool } = setup();
    const out = await controller.run(KEY, turn([]), {
      name: 'get_recent_orders',
      args: {},
    });
    expect(out).toEqual({
      error: "This person's role doesn't include this data.",
    });
    expect(runTool).not.toHaveBeenCalled();
  });

  it('runs an allowed tool for the signed company and store, never ones in the arguments', async () => {
    const { controller, runTool } = setup();
    await controller.run(KEY, turn(['orders.read']), {
      name: 'get_recent_orders',
      args: { companyId: 'attacker', storeId: 'attacker', limit: 5 },
    });
    expect(runTool).toHaveBeenCalledWith(
      'get_recent_orders',
      { companyId: 'attacker', storeId: 'attacker', limit: 5 },
      // The signed permissions and person travel too: tools checked per
      // item, and orders limited to the person's locations.
      {
        companyId: 'c1',
        storeId: 's1',
        channel: 'web',
        permissions: ['orders.read'],
        userId: 'u1',
      },
    );
  });
});
