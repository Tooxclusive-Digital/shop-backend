import { DealQuotesService } from '../deal-quotes.service';

/**
 * A quote staff make goes straight onto a deal: the customer's open one,
 * or a new one. Each step it builds on (finding the quote, the deals it
 * could join, adding it, opening a deal) is the quote page's own and is
 * stubbed here; this is about which one it picks, and when it does
 * nothing at all.
 */
describe('DealQuotesService.connectNewQuote', () => {
  const sales = {
    id: 'amaka',
    companyId: 'co',
    permissions: [
      'quotes.create',
      'deals.read',
      'deals.create',
      'deals.update',
    ],
  };
  const quote = {
    id: 'q1',
    storeId: 's1',
    customerId: 'cust1' as string | null,
    customerEmail: null as string | null,
    dealId: null as string | null,
  };

  function make({
    followUps = true,
    found = quote,
    deals = [] as { id: string }[],
    pipelines = [{ id: 'p1' }] as { id: string }[],
  } = {}) {
    const companySettings = {
      isPluginEnabled: jest.fn(async () => followUps),
    };
    const service = new DealQuotesService(
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      companySettings as any,
    );
    const s = service as any;
    s.quoteFor = jest.fn(async () => found);
    s.dealOptions = jest.fn(async () => ({
      quoteId: found.id,
      dealId: null,
      deals,
      pipelines,
    }));
    s.attach = jest.fn(async () => ({ quoteId: found.id, movedTo: null }));
    s.newDealFromQuote = jest.fn(async () => ({
      dealId: 'new-deal',
      movedTo: null,
    }));
    return { service, s, companySettings };
  }

  it("joins the customer's open deal when there is one", async () => {
    const { service, s } = make({ deals: [{ id: 'd1' }, { id: 'd2' }] });
    await expect(service.connectNewQuote(sales, 'q1')).resolves.toEqual({
      dealId: 'd1',
      opened: false,
    });
    expect(s.attach).toHaveBeenCalledWith(
      sales,
      'd1',
      'q1',
      undefined,
      undefined,
    );
    expect(s.newDealFromQuote).not.toHaveBeenCalled();
  });

  it('opens a deal when the customer has no open one', async () => {
    const { service, s } = make();
    await expect(service.connectNewQuote(sales, 'q1')).resolves.toEqual({
      dealId: 'new-deal',
      opened: true,
    });
    expect(s.newDealFromQuote).toHaveBeenCalledWith(
      sales,
      'q1',
      {},
      undefined,
      undefined,
    );
  });

  it('opens one for a quote with an email but no customer linked', async () => {
    const { service } = make({
      found: { ...quote, customerId: null, customerEmail: 'ada@x.test' },
    });
    await expect(service.connectNewQuote(sales, 'q1')).resolves.toEqual({
      dealId: 'new-deal',
      opened: true,
    });
  });

  it('leaves a quote with only a typed name alone', async () => {
    const { service, s } = make({
      found: { ...quote, customerId: null, customerEmail: '  ' },
    });
    await expect(service.connectNewQuote(sales, 'q1')).resolves.toBeNull();
    expect(s.dealOptions).not.toHaveBeenCalled();
  });

  it('does nothing without Follow-ups', async () => {
    const { service, s } = make({ followUps: false });
    await expect(service.connectNewQuote(sales, 'q1')).resolves.toBeNull();
    expect(s.quoteFor).not.toHaveBeenCalled();
  });

  it('does nothing for someone who may not add and change deals', async () => {
    const { service, companySettings } = make();
    const viewer = { ...sales, permissions: ['quotes.create', 'deals.read'] };
    await expect(service.connectNewQuote(viewer, 'q1')).resolves.toBeNull();
    expect(companySettings.isPluginEnabled).not.toHaveBeenCalled();
  });

  it('does nothing for a quote already on a deal', async () => {
    const { service, s } = make({ found: { ...quote, dealId: 'd9' } });
    await expect(service.connectNewQuote(sales, 'q1')).resolves.toBeNull();
    expect(s.dealOptions).not.toHaveBeenCalled();
  });

  it('does nothing in a store with no pipeline', async () => {
    const { service, s } = make({ pipelines: [] });
    await expect(service.connectNewQuote(sales, 'q1')).resolves.toBeNull();
    expect(s.newDealFromQuote).not.toHaveBeenCalled();
  });

  it('never fails the quote: a failure leaves it without a deal', async () => {
    const { service, s } = make();
    s.newDealFromQuote.mockRejectedValueOnce(new Error('no owner'));
    await expect(service.connectNewQuote(sales, 'q1')).resolves.toBeNull();
  });
});
