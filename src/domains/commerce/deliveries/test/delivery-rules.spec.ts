/// <reference types="jest" />
import {
  addressLine,
  areaOf,
  deliveryNeed,
  isFailedReason,
  mayDeliverFromPacked,
  proofFromPacked,
  whoTakesIt,
} from '../delivery-rules';

const order = (over: Partial<Parameters<typeof deliveryNeed>[0]>) => ({
  status: 'paid',
  deliveryMethodType: 'shipping',
  paidAt: new Date(),
  ...over,
});

describe('deliveryNeed', () => {
  it('opens one, not packed, once a delivery order is paid in full', () => {
    expect(deliveryNeed(order({}))).toEqual({ kind: 'open', packed: false });
  });

  it('opens one for an unpaid order sent for dispatch', () => {
    expect(
      deliveryNeed(order({ status: 'awaiting_dispatch', paidAt: null })),
    ).toEqual({ kind: 'open', packed: false });
  });

  it('is packed once fulfilled or dispatch confirmed', () => {
    expect(deliveryNeed(order({ status: 'fulfilled' }))).toEqual({
      kind: 'open',
      packed: true,
    });
    expect(deliveryNeed(order({ status: 'dispatched' }))).toEqual({
      kind: 'open',
      packed: true,
    });
  });

  it('waits while a lay-buy or pending order is not paid', () => {
    expect(deliveryNeed(order({ status: 'lay_buy', paidAt: null }))).toEqual({
      kind: 'none',
    });
    expect(
      deliveryNeed(order({ status: 'pending_payment', paidAt: null })),
    ).toEqual({ kind: 'none' });
  });

  it('calls it off when the order ends or stops being a delivery', () => {
    expect(deliveryNeed(order({ status: 'cancelled' }))).toEqual({
      kind: 'cancel',
    });
    expect(deliveryNeed(order({ status: 'refunded' }))).toEqual({
      kind: 'cancel',
    });
    expect(deliveryNeed(order({ deliveryMethodType: 'pickup' }))).toEqual({
      kind: 'cancel',
    });
    expect(deliveryNeed(order({ deliveryMethodType: null }))).toEqual({
      kind: 'cancel',
    });
  });

  it('never opens one for a completed order', () => {
    expect(deliveryNeed(order({ status: 'completed' }))).toEqual({
      kind: 'none',
    });
  });

  it('keeps a partly refunded order going', () => {
    expect(deliveryNeed(order({ status: 'partially_refunded' }))).toEqual({
      kind: 'open',
      packed: false,
    });
  });
});

describe('addresses', () => {
  it('names the area once when city and state are the same', () => {
    expect(areaOf({ city: 'Lagos', state: 'Lagos' })).toBe('Lagos');
    expect(areaOf({ city: 'Lekki', state: 'Lagos' })).toBe('Lekki, Lagos');
    expect(areaOf(null)).toBeNull();
  });

  it('puts the address on one line, skipping blanks', () => {
    expect(
      addressLine({ address1: '3 Admiralty Way', address2: '', city: 'Lekki' }),
    ).toBe('3 Admiralty Way, Lekki');
  });
});

describe('isFailedReason', () => {
  it('knows the five reasons', () => {
    expect(isFailedReason('not_home')).toBe(true);
    expect(isFailedReason('other')).toBe(true);
    expect(isFailedReason('toString')).toBe(false);
  });
});

describe('whoTakesIt', () => {
  const base = { actorId: 'me', assignedUserId: null, riderName: null };

  it('gives a delivery nobody has to whoever presses the button', () => {
    expect(whoTakesIt(base)).toEqual({
      userId: 'me',
      name: null,
      forOther: false,
      heldByOther: false,
    });
  });

  it('keeps your own delivery with you', () => {
    expect(whoTakesIt({ ...base, assignedUserId: 'me' })).toMatchObject({
      userId: 'me',
      forOther: false,
    });
  });

  it("marks a step on someone else's delivery as for them", () => {
    expect(whoTakesIt({ ...base, assignedUserId: 'kunle' })).toEqual({
      userId: 'kunle',
      name: null,
      forOther: true,
      heldByOther: true,
    });
    expect(whoTakesIt({ ...base, riderName: 'Musa' })).toMatchObject({
      userId: null,
      name: 'Musa',
      forOther: true,
      heldByOther: true,
    });
  });

  it('lets the office name a rider without an account, over any id', () => {
    expect(
      whoTakesIt({ ...base, riderId: 'kunle', named: '  Musa (okada)  ' }),
    ).toMatchObject({ userId: null, name: 'Musa (okada)', forOther: true });
  });

  it('lets the office choose a rider by id', () => {
    expect(whoTakesIt({ ...base, riderId: 'kunle' })).toMatchObject({
      userId: 'kunle',
      forOther: true,
      heldByOther: false,
    });
  });
});

describe('delivered without going out', () => {
  const who = {
    mine: false,
    manager: false,
    takes: false,
    held: false,
  };

  it('lets whoever could send it out mark it delivered', () => {
    expect(mayDeliverFromPacked({ ...who, mine: true, held: true })).toBe(true);
    expect(mayDeliverFromPacked({ ...who, manager: true, held: true })).toBe(
      true,
    );
    expect(mayDeliverFromPacked({ ...who, takes: true })).toBe(true);
  });

  it('keeps riders off a delivery someone else has', () => {
    expect(mayDeliverFromPacked({ ...who, takes: true, held: true })).toBe(
      false,
    );
    expect(mayDeliverFromPacked(who)).toBe(false);
  });

  it('asks a code store for a photo and who took it, since no code went', () => {
    expect(proofFromPacked('code', false)).toBe('photo_and_name');
    expect(proofFromPacked('photo', false)).toBe('photo');
    expect(proofFromPacked('tap', false)).toBe('tap');
  });

  it('takes the office’s word for a courier', () => {
    expect(proofFromPacked('code', true)).toBe('tap');
    expect(proofFromPacked('photo', true)).toBe('tap');
  });
});
