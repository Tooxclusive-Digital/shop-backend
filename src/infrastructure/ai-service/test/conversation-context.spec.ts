/// <reference types="jest" />
import {
  signConversationContext,
  verifyConversationContext,
} from '../conversation-context';
import { signTurnContext, verifyTurnContext } from '../turn-context';

const KEY = 'shared-key';
const ctx = {
  companyId: 'c1',
  storeId: 's1',
  conversationId: 'conv1',
  customerId: 'cust1',
  mode: 'try' as const,
};

describe('conversation context', () => {
  it('reads back what was signed', () => {
    const token = signConversationContext(ctx, KEY);
    expect(verifyConversationContext(token, KEY)).toMatchObject({
      ...ctx,
      kind: 'agent',
    });
  });

  it('keeps a guest as a null customer', () => {
    const token = signConversationContext({ ...ctx, customerId: null }, KEY);
    expect(verifyConversationContext(token, KEY)?.customerId).toBeNull();
  });

  it('carries the tools the turn may use', () => {
    const token = signConversationContext(
      { ...ctx, tools: ['search_products', 'hand_over'] },
      KEY,
    );
    expect(verifyConversationContext(token, KEY)?.tools).toEqual([
      'search_products',
      'hand_over',
    ]);
  });

  it('refuses tools that are not a list of names', () => {
    const token = signConversationContext(
      { ...ctx, tools: 'all' as unknown as string[] },
      KEY,
    );
    expect(verifyConversationContext(token, KEY)).toBeNull();
  });

  it('refuses a context signed with another key', () => {
    const token = signConversationContext(ctx, 'other-key');
    expect(verifyConversationContext(token, KEY)).toBeNull();
  });

  it('refuses a context whose customer was changed', () => {
    const token = signConversationContext(ctx, KEY);
    const [payload, signature] = token.split('.');
    const body = JSON.parse(Buffer.from(payload, 'base64url').toString());
    const forged = Buffer.from(
      JSON.stringify({ ...body, customerId: 'someone-else' }),
    ).toString('base64url');
    expect(verifyConversationContext(`${forged}.${signature}`, KEY)).toBeNull();
  });

  it('refuses an expired context', () => {
    const token = signConversationContext(ctx, KEY, Date.now() - 10 * 60_000);
    expect(verifyConversationContext(token, KEY)).toBeNull();
  });

  it("won't take the AI Assistant's turn context, nor give one", () => {
    const turn = signTurnContext(
      {
        companyId: 'c1',
        storeId: 's1',
        userId: 'u1',
        channel: 'web',
        permissions: ['orders.read'],
      },
      KEY,
    );
    expect(verifyConversationContext(turn, KEY)).toBeNull();
    expect(
      verifyTurnContext(signConversationContext(ctx, KEY), KEY),
    ).toBeNull();
  });
});
