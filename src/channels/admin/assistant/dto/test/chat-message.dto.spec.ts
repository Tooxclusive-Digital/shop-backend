import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { ChatMessageDto } from '../chat-message.dto';

const STORE = '0190f3c2-0000-7000-8000-0000000000aa';
const row = (n: number) => ({
  id: `0190f3c2-0000-7000-8000-${String(n).padStart(12, '0')}`,
  label: `ORD-${n}`,
});

const check = (pageContext: unknown) =>
  validate(
    plainToInstance(ChatMessageDto, {
      storeId: STORE,
      message: 'Chase these',
      pageContext,
    }),
  );

describe('ChatMessageDto page selection', () => {
  it('takes up to 50 ticked rows of a known kind', async () => {
    expect(
      await check({
        page: 'orders_list',
        selection: { kind: 'orders', items: [row(1), row(2)] },
      }),
    ).toEqual([]);
  });

  it('refuses more than 50 rows, an unknown kind or a bad id', async () => {
    expect(
      await check({
        page: 'orders_list',
        selection: {
          kind: 'orders',
          items: Array.from({ length: 51 }, (_, i) => row(i)),
        },
      }),
    ).not.toEqual([]);
    expect(
      await check({
        page: 'x',
        selection: { kind: 'invoices', items: [row(1)] },
      }),
    ).not.toEqual([]);
    expect(
      await check({
        page: 'x',
        selection: { kind: 'orders', items: [{ id: 'nope', label: 'ORD-1' }] },
      }),
    ).not.toEqual([]);
  });
});
