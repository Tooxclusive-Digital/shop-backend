import { BadRequestException } from '@nestjs/common';
import {
  BookingPaymentsService,
  bookingAttemptReference,
  bookingCharge,
} from '../booking-payments.service';
import {
  appointments,
  bookingPaymentAttempts,
  payments,
} from 'src/infrastructure/drizzle/schema';
import { PaystackTransactionNotFoundException } from 'src/domains/billing/payment/services/paystack.service';

const COMPANY = 'co-1';
const STORE = 'store-1';
const APPT = 'appt-1';
const ATTEMPT = '019a0000-0000-7000-8000-00000000abcd';
const BANK = {
  accountName: 'Ivory Lane Studio',
  accountNumber: '0123456789',
  bankName: 'GTBank',
  requireProof: true,
};

/**
 * Paying to book: the slot is held while the guest pays, and a confirmed
 * payment (whoever confirms it first) becomes the booking's order and
 * payment and confirms the booking. What's tested is what gets written and
 * called, not that Drizzle composes SQL.
 */
function makeDb(selects: unknown[][]) {
  const queue = [...selects];
  const writes: Array<{
    op: 'insert' | 'update';
    table: unknown;
    values: any;
  }> = [];
  const chain = (rows: unknown) => {
    const c: Record<string, unknown> = {};
    for (const m of ['from', 'where', 'limit', 'orderBy', 'innerJoin'])
      c[m] = () => c;
    c.execute = async () => rows;
    return c;
  };
  const db: any = {
    select: jest.fn(() => chain(queue.shift() ?? [])),
    insert: (table: unknown) => ({
      values: (values: any) => {
        writes.push({ op: 'insert', table, values });
        return {
          execute: async () => [],
          returning: () => ({ execute: async () => [{ id: 'pay-new' }] }),
        };
      },
    }),
    update: (table: unknown) => ({
      set: (values: any) => {
        writes.push({ op: 'update', table, values });
        const w: any = { execute: async () => [] };
        w.where = () => w;
        return w;
      },
    }),
    query: {
      services: { findFirst: jest.fn() },
      appointments: { findFirst: jest.fn().mockResolvedValue(null) },
      stores: {
        findFirst: jest.fn().mockResolvedValue({
          name: 'Ivory Lane Studio',
          defaultLocale: 'en-NG',
          storeEmail: 'hello@ivorylane.test',
        }),
      },
      bookingResources: {
        findFirst: jest.fn().mockResolvedValue({ timezone: 'Africa/Lagos' }),
      },
    },
  };
  db.transaction = async (cb: (tx: unknown) => unknown) => cb(db);
  return { db, writes };
}

function make(selects: unknown[][] = []) {
  const { db, writes } = makeDb(selects);
  const deps = {
    bookingCheckout: {
      takesPaymentToBook: jest.fn().mockResolvedValue(true),
      bookingMethods: jest.fn().mockResolvedValue({
        paystack: true,
        bankTransfer: BANK,
        whatsapp: true,
      }),
      start: jest.fn().mockResolvedValue({
        appointmentId: APPT,
        appointment: {
          id: APPT,
          serviceId: 'svc-1',
          resourceId: 'res-1',
          guestName: 'Ada',
          guestEmail: 'ada@example.com',
          startAt: new Date('2026-10-13T10:00:00Z'),
          endAt: new Date('2026-10-13T12:00:00Z'),
          priceMinor: 2_500_000,
          depositMinor: 750_000,
          currency: 'NGN',
          holdExpiresAt: new Date('2026-10-13T10:30:00Z'),
        },
        addonsTotalMinor: 0,
      }),
    },
    appointments: { updateStatus: jest.fn().mockResolvedValue({}) },
    appointmentOrders: {
      ensureOrderForAppointment: jest
        .fn()
        .mockResolvedValue({ orderId: 'order-1', created: true }),
    },
    paystack: {
      initializeTransaction: jest
        .fn()
        .mockResolvedValue({ data: { accessCode: 'ac_123' } }),
      verifyTransaction: jest.fn(),
      assertPaidToCompany: jest.fn().mockResolvedValue(undefined),
    },
    payment: {
      finalizeGatewayPaymentForOrder: jest
        .fn()
        .mockResolvedValue({ paymentId: 'pay-1', alreadyProcessed: false }),
    },
    notifications: { create: jest.fn().mockResolvedValue({}) },
    bookingRequestAdminEmail: { sendBookingRequestAdminEmail: jest.fn() },
    notificationPrefs: {
      storeEmailRecipients: jest.fn().mockResolvedValue([]),
    },
    bookingTransferDueEmail: {
      sendBookingTransferDueEmail: jest.fn().mockResolvedValue({}),
    },
  };
  const svc = new BookingPaymentsService(
    db,
    deps.bookingCheckout as any,
    deps.appointments as any,
    deps.appointmentOrders as any,
    deps.paystack as any,
    deps.payment as any,
    deps.notifications as any,
    deps.bookingRequestAdminEmail as any,
    deps.notificationPrefs as any,
    deps.bookingTransferDueEmail as any,
  );
  return { svc, db, writes, ...deps };
}

const attempt = (over: Record<string, unknown> = {}) =>
  ({
    id: ATTEMPT,
    companyId: COMPANY,
    storeId: STORE,
    appointmentId: APPT,
    provider: 'paystack',
    reference: bookingAttemptReference(ATTEMPT),
    accessCode: 'ac_123',
    kind: 'deposit',
    amountMinor: 750_000,
    currency: 'NGN',
    status: 'open',
    ...over,
  }) as any;

const paidCharge = (over: Record<string, unknown> = {}) => ({
  verified: true,
  status: 'success',
  amount: 7500,
  currency: 'NGN',
  paidAt: '2026-10-13T10:05:00Z',
  channel: 'card',
  gatewayResponse: 'Approved',
  customer: null,
  authorization: null,
  split: {
    platformFeeMinor: 7500,
    gatewayFeeMinor: 11250,
    merchantSettledMinor: 731250,
    settlementModel: 'subaccount',
  },
  raw: { metadata: { bookingAttemptId: ATTEMPT, appointmentId: APPT } },
  ...over,
});

const booking = {
  storeId: STORE,
  serviceId: 'svc-1',
  guestName: 'Ada',
  guestEmail: 'ada@example.com',
  startAt: '2026-10-13T10:00:00Z',
};

describe('bookingCharge', () => {
  it('charges the deposit when the service has one', () => {
    expect(
      bookingCharge({
        priceMinor: 2_500_000,
        depositMinor: 750_000,
        addonsTotalMinor: 0,
      }),
    ).toEqual({ kind: 'deposit', amountMinor: 750_000 });
  });

  it('charges the full price, add-ons included, when it has none', () => {
    expect(
      bookingCharge({
        priceMinor: 1_200_000,
        depositMinor: null,
        addonsTotalMinor: 400_000,
      }),
    ).toEqual({ kind: 'full', amountMinor: 1_600_000 });
  });
});

describe('BookingPaymentsService.start', () => {
  it('holds the slot and starts a Paystack payment for the deposit', async () => {
    const t = make();
    t.db.query.services.findFirst.mockResolvedValue({
      priceMinor: 2_500_000,
      pricingType: 'flat',
    });

    const res = await t.svc.start(COMPANY, booking as any, {
      callbackUrl: null,
    });

    expect(t.bookingCheckout.start).toHaveBeenCalledWith(
      COMPANY,
      booking,
      undefined,
      { holdMinutes: 30 },
    );
    const inserted = t.writes.find(
      (w) => w.op === 'insert' && w.table === bookingPaymentAttempts,
    )?.values;
    expect(inserted).toMatchObject({
      appointmentId: APPT,
      provider: 'paystack',
      kind: 'deposit',
      amountMinor: 750_000,
      currency: 'NGN',
    });
    expect(t.paystack.initializeTransaction).toHaveBeenCalledWith(
      expect.objectContaining({
        amount: 7500,
        currency: 'NGN',
        reference: inserted.reference,
        metadata: { bookingAttemptId: inserted.id, appointmentId: APPT },
      }),
    );
    expect(res).toMatchObject({
      accessCode: 'ac_123',
      kind: 'deposit',
      amountMinor: 750_000,
    });
  });

  it("refuses a store that doesn't take payment to book", async () => {
    const t = make();
    t.bookingCheckout.takesPaymentToBook.mockResolvedValue(false);

    await expect(
      t.svc.start(COMPANY, booking as any, {}),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(t.bookingCheckout.start).not.toHaveBeenCalled();
  });

  it('refuses a store that takes transfers but not Paystack', async () => {
    const t = make();
    t.bookingCheckout.bookingMethods.mockResolvedValue({
      paystack: false,
      bankTransfer: BANK,
      whatsapp: false,
    });

    await expect(t.svc.start(COMPANY, booking as any, {})).rejects.toThrow(
      'This store does not take payment online',
    );
    expect(t.bookingCheckout.start).not.toHaveBeenCalled();
  });

  it('refuses a service booked by enquiry', async () => {
    const t = make();
    t.db.query.services.findFirst.mockResolvedValue({
      priceMinor: null,
      pricingType: 'custom',
    });

    await expect(t.svc.start(COMPANY, booking as any, {})).rejects.toThrow(
      'This service is booked by enquiry, not online',
    );
    expect(t.bookingCheckout.start).not.toHaveBeenCalled();
  });

  it("frees the slot when Paystack won't start the payment", async () => {
    const t = make();
    t.db.query.services.findFirst.mockResolvedValue({
      priceMinor: 2_500_000,
      pricingType: 'flat',
    });
    t.paystack.initializeTransaction.mockRejectedValue(
      new BadRequestException('no'),
    );

    await expect(t.svc.start(COMPANY, booking as any, {})).rejects.toThrow(
      'no',
    );
    expect(
      t.writes.find((w) => w.op === 'update' && w.table === appointments)
        ?.values,
    ).toMatchObject({ status: 'cancelled' });
  });
});

describe('BookingPaymentsService.request', () => {
  const priced = (t: ReturnType<typeof make>) =>
    t.db.query.services.findFirst.mockResolvedValue({
      priceMinor: 2_500_000,
      pricingType: 'flat',
    });

  it('holds the slot a day for a transfer, with a pending payment to send proof against', async () => {
    const t = make();
    priced(t);
    t.db.query.appointments.findFirst.mockResolvedValue({
      id: APPT,
      serviceId: 'svc-1',
      guestName: 'Ada',
      guestEmail: 'ada@example.com',
      startAt: new Date('2026-10-13T10:00:00Z'),
      priceMinor: 2_500_000,
      currency: 'NGN',
    });

    const res = await t.svc.request(COMPANY, booking as any, 'bank_transfer');

    expect(t.bookingCheckout.start).toHaveBeenCalledWith(
      COMPANY,
      booking,
      undefined,
      { holdMinutes: 24 * 60 },
    );
    expect(t.appointmentOrders.ensureOrderForAppointment).toHaveBeenCalledWith(
      t.db,
      COMPANY,
      APPT,
    );
    const payment = t.writes.find(
      (w) => w.op === 'insert' && w.table === payments,
    )?.values;
    expect(payment).toMatchObject({
      orderId: 'order-1',
      method: 'bank_transfer',
      status: 'pending',
      amountMinor: 750_000,
      currency: 'NGN',
    });
    expect(payment.reference).toMatch(/^BKG-[A-Z0-9]+$/);
    expect(res).toMatchObject({
      method: 'bank_transfer',
      appointmentId: APPT,
      paymentId: 'pay-new',
      kind: 'deposit',
      amountMinor: 750_000,
      reference: payment.reference,
      bankDetails: { accountNumber: '0123456789', bankName: 'GTBank' },
      requireProof: true,
    });
    expect(t.notifications.create).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'New booking awaiting a transfer',
        body: expect.stringContaining(`ref ${payment.reference}`),
      }),
    );
  });

  it('emails the guest what to transfer, where, and by when', async () => {
    const t = make();
    priced(t);

    const res = await t.svc.request(COMPANY, booking as any, 'bank_transfer');

    expect(
      t.bookingTransferDueEmail.sendBookingTransferDueEmail,
    ).toHaveBeenCalledWith(
      expect.objectContaining({
        toEmail: 'ada@example.com',
        storeName: 'Ivory Lane Studio',
        timezone: 'Africa/Lagos',
        amountMinor: 750_000,
        kind: 'deposit',
        totalMinor: 2_500_000,
        currency: 'NGN',
        reference: res.reference,
        holdExpiresAt: '2026-10-13T10:30:00.000Z',
        bankDetails: expect.objectContaining({ accountNumber: '0123456789' }),
        contactEmail: 'hello@ivorylane.test',
      }),
    );
  });

  it("still books when the guest's email fails", async () => {
    const t = make();
    priced(t);
    t.bookingTransferDueEmail.sendBookingTransferDueEmail.mockRejectedValue(
      new Error('resend down'),
    );

    await expect(
      t.svc.request(COMPANY, booking as any, 'bank_transfer'),
    ).resolves.toMatchObject({ paymentId: 'pay-new' });
  });

  it("frees the slot when the booking's order can't be made", async () => {
    const t = make();
    priced(t);
    t.appointmentOrders.ensureOrderForAppointment.mockRejectedValue(
      new BadRequestException('Store has no active inventory location'),
    );

    await expect(
      t.svc.request(COMPANY, booking as any, 'bank_transfer'),
    ).rejects.toThrow('Store has no active inventory location');
    expect(t.writes).toContainEqual(
      expect.objectContaining({
        op: 'update',
        table: appointments,
        values: expect.objectContaining({
          status: 'cancelled',
          cancellationReason: 'Booking could not be set up for a transfer',
        }),
      }),
    );
    expect(
      t.bookingTransferDueEmail.sendBookingTransferDueEmail,
    ).not.toHaveBeenCalled();
  });

  it('refuses a transfer when the store has no account to pay into', async () => {
    const t = make();
    priced(t);
    t.bookingCheckout.bookingMethods.mockResolvedValue({
      paystack: true,
      bankTransfer: null,
      whatsapp: true,
    });

    await expect(
      t.svc.request(COMPANY, booking as any, 'bank_transfer'),
    ).rejects.toThrow('This store does not take bank transfers');
    expect(t.bookingCheckout.start).not.toHaveBeenCalled();
  });

  it('refuses a transfer for a service booked by enquiry', async () => {
    const t = make();
    t.db.query.services.findFirst.mockResolvedValue({
      priceMinor: null,
      pricingType: 'custom',
    });

    await expect(
      t.svc.request(COMPANY, booking as any, 'bank_transfer'),
    ).rejects.toThrow('This service is booked by enquiry, not online');
    expect(t.bookingCheckout.start).not.toHaveBeenCalled();
  });

  it('sends a WhatsApp booking as a request for the merchant to accept', async () => {
    const t = make();
    t.bookingCheckout.start.mockResolvedValue({
      appointmentId: APPT,
      whatsappUrl: 'https://wa.me/2348000000000?text=hi',
      appointment: { id: APPT },
      addonsTotalMinor: 0,
    });

    const res = await t.svc.request(COMPANY, booking as any, 'whatsapp');

    expect(t.bookingCheckout.start).toHaveBeenCalledWith(
      COMPANY,
      booking,
      undefined,
      { approval: true },
    );
    expect(res).toEqual({
      method: 'whatsapp',
      appointmentId: APPT,
      whatsappUrl: 'https://wa.me/2348000000000?text=hi',
    });
    expect(t.writes).toHaveLength(0);
  });

  it("refuses WhatsApp when the store doesn't offer it", async () => {
    const t = make();
    t.bookingCheckout.bookingMethods.mockResolvedValue({
      paystack: true,
      bankTransfer: BANK,
      whatsapp: false,
    });

    await expect(
      t.svc.request(COMPANY, booking as any, 'whatsapp'),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(t.bookingCheckout.start).not.toHaveBeenCalled();
  });

  it('refuses either on a store not on a booking theme', async () => {
    const t = make();
    t.bookingCheckout.takesPaymentToBook.mockResolvedValue(false);

    await expect(
      t.svc.request(COMPANY, booking as any, 'whatsapp'),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      t.svc.request(COMPANY, booking as any, 'bank_transfer'),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});

describe('BookingPaymentsService: transfer hooks', () => {
  it('keeps the slot held once the guest sends proof', async () => {
    const t = make([[{ orderId: 'order-1' }]]);

    await t.svc.onEvidenceUploaded(COMPANY, 'pay-new');

    expect(t.writes).toEqual([
      expect.objectContaining({
        op: 'update',
        table: appointments,
        values: expect.objectContaining({ holdExpiresAt: null }),
      }),
    ]);
  });

  it('leaves proof for an order with no booking alone', async () => {
    const t = make([[{ orderId: null }]]);

    await t.svc.onEvidenceUploaded(COMPANY, 'pay-other');

    expect(t.writes).toHaveLength(0);
  });

  it('confirms a held booking when the merchant confirms its transfer', async () => {
    const t = make([[{ id: APPT, status: 'pending' }]]);

    await t.svc.onOrderPaymentConfirmed(COMPANY, 'order-1');

    expect(t.writes).toEqual([
      expect.objectContaining({
        table: appointments,
        values: expect.objectContaining({ paymentStatus: 'succeeded' }),
      }),
    ]);
    expect(t.appointments.updateStatus).toHaveBeenCalledWith(COMPANY, APPT, {
      status: 'confirmed',
    });
  });

  it('does nothing for an order that is not a booking', async () => {
    const t = make([[]]);

    await t.svc.onOrderPaymentConfirmed(COMPANY, 'order-9');

    expect(t.writes).toHaveLength(0);
    expect(t.appointments.updateStatus).not.toHaveBeenCalled();
  });
});

describe('BookingPaymentsService.confirm', () => {
  it('records the order and payment, confirms the booking and tells the merchant once', async () => {
    // Selects in order: the appointment (hold check), any existing payment
    // for this reference, the appointment's status before confirming.
    const t = make([
      [{ status: 'pending', cancellationReason: null }],
      [],
      [{ status: 'pending' }],
    ]);
    t.paystack.verifyTransaction.mockResolvedValue(paidCharge());

    const outcome = await t.svc.confirm(attempt());

    expect(outcome).toEqual({ state: 'paid', appointmentId: APPT });
    expect(
      t.writes.find((w) => w.op === 'insert' && w.table === payments)?.values,
    ).toMatchObject({
      orderId: 'order-1',
      method: 'gateway',
      provider: 'paystack',
      status: 'pending',
      amountMinor: 750_000,
      providerRef: attempt().reference,
    });
    expect(t.payment.finalizeGatewayPaymentForOrder).toHaveBeenCalledWith(
      expect.objectContaining({
        orderId: 'order-1',
        providerRef: attempt().reference,
        amountMinor: 750_000,
        settlementModel: 'subaccount',
      }),
    );
    expect(t.appointments.updateStatus).toHaveBeenCalledWith(COMPANY, APPT, {
      status: 'confirmed',
    });
    expect(
      t.writes.find(
        (w) => w.op === 'update' && w.table === bookingPaymentAttempts,
      )?.values,
    ).toMatchObject({ status: 'paid', orderId: 'order-1' });
  });

  it("doesn't tell the merchant again when the payment was already recorded", async () => {
    const t = make([
      [{ status: 'confirmed', cancellationReason: null }],
      [{ id: 'pay-1' }],
      [{ status: 'confirmed' }],
    ]);
    t.paystack.verifyTransaction.mockResolvedValue(paidCharge());
    t.payment.finalizeGatewayPaymentForOrder.mockResolvedValue({
      alreadyProcessed: true,
    });

    await t.svc.confirm(attempt());

    expect(t.notifications.create).not.toHaveBeenCalled();
    expect(t.appointments.updateStatus).not.toHaveBeenCalled();
    // An existing payment for this reference isn't added twice.
    expect(
      t.writes.some((w) => w.op === 'insert' && w.table === payments),
    ).toBe(false);
  });

  it('refuses a charge that is not for this booking', async () => {
    const t = make();
    t.paystack.verifyTransaction.mockResolvedValue(
      paidCharge({
        amount: 100,
        raw: { metadata: { bookingAttemptId: ATTEMPT, appointmentId: APPT } },
      }),
    );

    await expect(t.svc.confirm(attempt())).rejects.toThrow(
      'This payment does not match the booking.',
    );
    expect(t.payment.finalizeGatewayPaymentForOrder).not.toHaveBeenCalled();
  });

  it('says pending while Paystack has no record of the payment yet', async () => {
    const t = make();
    t.paystack.verifyTransaction.mockRejectedValue(
      new PaystackTransactionNotFoundException('not found'),
    );

    await expect(t.svc.confirm(attempt())).resolves.toEqual({
      state: 'pending',
    });
  });

  it('holds a payment for review when the booking was cancelled, not lapsed', async () => {
    const t = make([
      [{ status: 'cancelled', cancellationReason: 'Guest cancelled' }],
    ]);
    t.paystack.verifyTransaction.mockResolvedValue(paidCharge());

    await expect(t.svc.confirm(attempt())).resolves.toEqual({
      state: 'received',
    });
    expect(
      t.writes.find(
        (w) => w.op === 'update' && w.table === bookingPaymentAttempts,
      )?.values,
    ).toMatchObject({ status: 'needs_review' });
    expect(t.notifications.create).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'Booking payment needs your attention',
      }),
    );
    expect(t.payment.finalizeGatewayPaymentForOrder).not.toHaveBeenCalled();
  });

  it('puts a lapsed hold back when the payment lands and confirms it', async () => {
    const t = make([
      [
        {
          status: 'cancelled',
          cancellationReason: 'Booking hold expired before confirmation',
        },
      ],
      [],
      [{ status: 'pending' }],
    ]);
    t.paystack.verifyTransaction.mockResolvedValue(paidCharge());

    await expect(t.svc.confirm(attempt())).resolves.toEqual({
      state: 'paid',
      appointmentId: APPT,
    });
    expect(
      t.writes.find((w) => w.op === 'update' && w.table === appointments)
        ?.values,
    ).toMatchObject({ status: 'pending', cancellationReason: null });
  });
});
