import { movementBucket } from '../movement-buckets';

describe('movementBucket', () => {
  it('puts the till and walk-in orders under sold in store', () => {
    expect(movementBucket('pos_deduct', -1, false)).toBe('soldInStore');
    expect(movementBucket('pos_deduct_forced', -1, false)).toBe('soldInStore');
    expect(movementBucket('fulfill', -1, true)).toBe('soldInStore');
  });

  it('puts every other fulfilled order under sold online', () => {
    expect(movementBucket('fulfill', -2, false)).toBe('soldOnline');
  });

  it('names returns and each side of a transfer', () => {
    expect(movementBucket('return_restock', 1, false)).toBe('returned');
    expect(movementBucket('transfer_in', 3, false)).toBe('transferIn');
    expect(movementBucket('transfer_out', -3, false)).toBe('transferOut');
  });

  it('splits manual adjustments by direction', () => {
    expect(movementBucket('adjustment', 5, false)).toBe('adjustedIn');
    expect(movementBucket('adjustment', -5, false)).toBe('adjustedOut');
  });

  it('keeps a type it does not know, under Other', () => {
    expect(movementBucket('something_new', 1, false)).toBe('other');
  });
});
