import { extractPlainText } from '../layout/plain-text';
import {
  ABANDONED_CART,
  ASYNC_EMAIL_FIXTURES,
  EMAIL_FIXTURES,
} from './email-fixtures';
import { orderPaymentConfirmedHtml } from '../templates/order-payment-confirmed.html';
import { abandonedCartHtml } from '../templates/abandoned-cart.html';

describe('email templates', () => {
  const rendered = Object.entries(EMAIL_FIXTURES).map(
    ([name, render]) => [name, extractPlainText(render())] as const,
  );

  it.each(rendered)(
    '%s renders without leftover placeholders',
    (_name, { html, text }) => {
      for (const out of [html, text ?? '']) {
        expect(out).not.toMatch(
          /\bundefined\b|\bNaN\b|\[object Object\]|>null</,
        );
      }
    },
  );

  it.each(rendered)(
    '%s carries no CentaHR branding or old assets',
    (_name, { html }) => {
      expect(html).not.toMatch(/CentaHR|centa-hr\.s3|#00626f/i);
    },
  );

  it.each(rendered)(
    '%s has a preview text and a plain-text part',
    (_name, { html, text }) => {
      expect(html).toMatch(/<div style="display:none[^"]*">[^<]{10,}/);
      expect(text && text.length).toBeGreaterThan(40);
      expect(text).not.toMatch(/<[a-z][^>]*>/i);
    },
  );

  it('store mail is signed off by the store, platform mail by SalesCenta', () => {
    const store = extractPlainText(EMAIL_FIXTURES.bookingConfirmed()).text!;
    expect(store).toContain('Ivory Lane · 12 Admiralty Way, Lekki, Lagos');
    expect(store).toContain('Powered by SalesCenta');

    const platform = extractPlainText(EMAIL_FIXTURES.verifyLogin()).text!;
    expect(platform).toContain('SalesCenta · Help centre');
    expect(platform).not.toContain('Powered by SalesCenta');
  });

  it('a plan bought in the phone app is never asked to pay on the web', () => {
    const { html, text } = extractPlainText(
      EMAIL_FIXTURES.subscriptionPastDueAppStore(),
    );
    expect(html).toContain('https://apps.apple.com/account/subscriptions');
    expect(html).not.toContain('app.salescenta.com/billing');
    expect(text).not.toContain('Renew now');
  });

  it('the AI Assistant review lists the cards and each flagged conversation', () => {
    const { html, text } = extractPlainText(EMAIL_FIXTURES.assistantReview());
    expect(html).toContain('3 conversations to look at');
    expect(text).toContain('42 conversations with the AI Assistant');
    expect(text).toContain('Order changes');
    expect(text).toContain('4 confirmed · 1 undone · 1 cancelled');
    expect(html).toContain('Ivory Lane · Funmi Adeyemi · Sat 21 Nov, 16:40');
    expect(text).toContain('Flagged: Corrected next');
    expect(text).toContain('And 1 more flagged conversation');
  });

  it('the health email lists what is new and how many more there are', () => {
    const { html, text } = extractPlainText(EMAIL_FIXTURES.healthReport());
    expect(html).toContain('2 new problems to look at');
    expect(text).toContain('Ivory Lane, Order ORD-000214, ₦145,000.00');
    expect(text).toContain('and 5 more');
    expect(html).toContain('Job not running: Exchange rates');
    expect(html).toContain('https://support.salescenta.com/admin/health');
  });

  it('the worker email says when jobs last ran, in Lagos time', () => {
    const { html, text } = extractPlainText(EMAIL_FIXTURES.workerStopped());
    expect(html).toContain('The worker has stopped');
    expect(text).toContain('since 15:23 on 31 December');
    expect(html).toContain('https://support.salescenta.com/admin/health');
  });

  it('the sign-in code email says how long the code lasts', () => {
    const { html, text } = extractPlainText(EMAIL_FIXTURES.verifyLogin());
    expect(html).toContain('482913');
    expect(text).toContain('expires in 10 minutes');
  });

  it('the password reset button opens the web page, with the app as a second option', () => {
    const { html, text } = extractPlainText(EMAIL_FIXTURES.passwordReset());
    const button = html.match(/<a href="([^"]+)"[^>]*>Reset password<\/a>/);
    expect(button?.[1]).toBe('https://app.salescenta.com/reset-password/abc');
    expect(html).toContain('href="salescenta://reset-password/abc"');
    expect(
      text!.indexOf('https://app.salescenta.com/reset-password/abc'),
    ).toBeLessThan(text!.indexOf('salescenta://reset-password/abc'));
  });

  it('the password reset says 24 hours everywhere', () => {
    const { html } = extractPlainText(EMAIL_FIXTURES.passwordReset());
    expect(html).toContain('24 hours');
    expect(html).not.toMatch(/1 hour\b/);
  });

  it('the payment email greets the customer by name when it has one', () => {
    const named = extractPlainText(
      EMAIL_FIXTURES.orderPaymentConfirmed(),
    ).text!;
    expect(named).toContain('Hi Adaeze, thanks for your order.');

    const { text } = extractPlainText(
      orderPaymentConfirmedHtml({
        orderNumber: 'ORD-000017',
        amount: 440000,
        currency: 'NGN',
        method: 'card_manual',
        paidAt: '2026-11-06T12:41:43.000Z',
        storeName: 'Ivory Lane',
        customerName: '  ',
      }),
    );
    expect(text).toContain('Thanks for your order.');
    expect(text).not.toContain('Hi ');
  });

  it('the out-for-delivery email carries the code and the rider’s name', () => {
    const { text } = extractPlainText(EMAIL_FIXTURES.deliveryOut());
    expect(text).toContain('4827');
    expect(text).toContain('Kunle');
    expect(text).toMatch(/only share the code/i);
  });

  it('the out-for-delivery email has no code when the store uses none', () => {
    const { text } = extractPlainText(EMAIL_FIXTURES.deliveryOutNoCode());
    expect(text).toContain('Kunle');
    expect(text).not.toMatch(/code/i);
  });

  it('the out-for-delivery email gives the tracking number and links to the Track page', () => {
    const html = EMAIL_FIXTURES.deliveryOutTracked();
    const { text } = extractPlainText(html);
    expect(text).toContain('Tracking number: 7KQ4-M9XP');
    expect(html).toContain('https://ivorylane.example/track/7KQ4-M9XP');
    expect(text).toContain('Track your order');
  });

  it('the courier email names the courier and its number, with no code', () => {
    const { text } = extractPlainText(EMAIL_FIXTURES.deliveryOutCourier());
    expect(text).toContain('with GIG Logistics');
    expect(text).toContain('GIG Logistics number: GIG-55012');
    expect(text).not.toMatch(/delivery code|Rider:/i);
  });

  it('the payment email gives a delivery order its tracking number', () => {
    const html = EMAIL_FIXTURES.orderPaymentConfirmedTracked();
    const { text } = extractPlainText(html);
    expect(text).toContain('Tracking number: 7KQ4-M9XP');
    expect(html).toContain('https://ivorylane.example/track/7KQ4-M9XP');
    // View your order stays.
    expect(text).toContain('View your order');
  });

  it('the return received email lists what is coming back', () => {
    const { text } = extractPlainText(EMAIL_FIXTURES.returnReceived());
    expect(text).toContain('Silk pillowcase, Ivory');
    expect(text).toContain('Wrong colour');
    expect(text).toMatch(/email you again once it’s done/i);
  });

  it('the return processed email says what the customer got', () => {
    const credit = extractPlainText(
      EMAIL_FIXTURES.returnProcessedCredit(),
    ).text!;
    expect(credit).toContain('30,000');
    expect(credit).toContain('45,000');
    expect(credit).toContain('CN-000004');
    expect(credit).not.toMatch(/refunded/i);

    const exchange = extractPlainText(
      EMAIL_FIXTURES.returnProcessedExchange(),
    ).text!;
    expect(exchange).toContain('ORD-000302');
    expect(exchange).toMatch(/covered by your return/i);
    expect(exchange).toContain('2,500');
    expect(exchange).toMatch(/pay for your exchange/i);
  });

  it('the delivered email names who took it in only without the code', () => {
    const withCode = extractPlainText(EMAIL_FIXTURES.deliveryDone()).text!;
    expect(withCode).not.toMatch(/received by/i);
    const without = extractPlainText(
      EMAIL_FIXTURES.deliveryDoneWithoutCode(),
    ).text!;
    expect(without).toMatch(/received by/i);
    expect(without).toContain('Musa (gate)');
  });

  it('rider alerts never show a price', () => {
    for (const html of [
      EMAIL_FIXTURES.deliveryAlertNew(),
      EMAIL_FIXTURES.deliveryAlertAssigned(),
      EMAIL_FIXTURES.deliveryAlertDispatch(),
    ]) {
      expect(extractPlainText(html).text).not.toMatch(/₦|NGN/);
    }
  });

  it('the sent-for-dispatch alert says who has the delivery', () => {
    const { text } = extractPlainText(EMAIL_FIXTURES.deliveryAlertDispatch());
    expect(text).toMatch(/sent for dispatch/i);
    expect(text).toContain('Kunle Ade');
  });

  it('the credits email never mentions SMS', () => {
    for (const name of ['lowCredit', 'lowCreditDepleted']) {
      expect(EMAIL_FIXTURES[name]()).not.toMatch(/\bSMS\b/);
    }
  });
});

describe('emails built on the campaign renderer', () => {
  let rendered: (readonly [string, ReturnType<typeof extractPlainText>])[] = [];

  beforeAll(async () => {
    rendered = await Promise.all(
      Object.entries(ASYNC_EMAIL_FIXTURES).map(
        async ([name, render]) =>
          [name, extractPlainText(await render())] as const,
      ),
    );
  });

  it('render the same checks as the other emails', () => {
    expect(rendered.length).toBeGreaterThan(0);
    for (const [, { html, text }] of rendered) {
      for (const out of [html, text ?? '']) {
        expect(out).not.toMatch(
          /\bundefined\b|\bNaN\b|\[object Object\]|>null</,
        );
      }
      expect(html).not.toMatch(/CentaHR|centa-hr\.s3|#00626f/i);
      expect(html).toMatch(/<div style="display:none[^"]*">[^<]{10,}/);
      expect(text && text.length).toBeGreaterThan(40);
      expect(text).not.toMatch(/<[a-z][^>]*>/i);
    }
  });
});

describe('the cart reminder', () => {
  it('shows the photo of an item that has one, and still lists one without', async () => {
    const { html, text } = extractPlainText(
      await abandonedCartHtml(ABANDONED_CART),
    );
    expect(html).toContain('https://cdn.ivorylane.example/silk-pillowcase.jpg');
    expect(html).toContain('Satin bonnet, Black');
    expect(html).toContain('2 × ₦15,000.00');
    expect(text).toContain('Amaka, you left something behind');
    expect(text).toContain('Cart total: ₦42,500.00');
  });

  it('every item and the button open the saved cart', async () => {
    const html = await abandonedCartHtml(ABANDONED_CART);
    const hrefs = [...html.matchAll(/href="([^"]+)"/g)].map((m) => m[1]);
    const cart = hrefs.filter((h) => h.includes('/cart/recover'));
    expect(cart.length).toBeGreaterThanOrEqual(3);
    // Untagged: it isn't a campaign.
    for (const h of cart) expect(h).not.toContain('utm_');
  });

  it('is in the store’s colours, with no unsubscribe line', async () => {
    const html = await abandonedCartHtml(ABANDONED_CART);
    expect(html).toContain('#7a4b3a');
    expect(html).toContain('12 Admiralty Way, Lekki, Lagos');
    expect(html).toContain('added items to your cart at Ivory Lane');
    expect(html).not.toContain('unsubscribeUrl');
    expect(html).not.toMatch(/unsubscribe/i);
  });

  it('counts the items past the sixth', async () => {
    const item = ABANDONED_CART.items[0];
    const html = await abandonedCartHtml({
      ...ABANDONED_CART,
      items: Array.from({ length: 8 }, (_, n) => ({
        ...item,
        name: `Silk pillowcase ${n + 1}`,
      })),
    });
    expect(html).toContain('Silk pillowcase 6');
    expect(html).not.toContain('Silk pillowcase 7');
    expect(html).toContain('And 2 more items in your cart.');
    // Photos in even frames, so the names line up.
    expect(html).toContain('class="sc-frame"');
  });

  it('works for a store that never set up its email', async () => {
    const { html, text } = extractPlainText(
      await abandonedCartHtml({
        ...ABANDONED_CART,
        look: undefined,
        customerName: null,
      }),
    );
    expect(html).toContain('Ivory Lane');
    expect(text).toContain('You left something behind');
  });
});
