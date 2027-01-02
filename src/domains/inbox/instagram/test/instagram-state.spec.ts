import { readState, signState } from '../instagram-state';

const SECRET = 'app-secret';
const who = { companyId: 'c1', storeId: 's1', userId: 'u1' };

describe('the state sent to Meta with a sign-in', () => {
  it('comes back as it went', () => {
    expect(readState(signState(who, SECRET), SECRET)).toEqual(who);
  });

  it('is refused when changed, signed by someone else, or older than 10 minutes', () => {
    const state = signState(who, SECRET, 1_000_000);
    expect(readState(state, SECRET, 1_000_000 + 9 * 60_000)).toEqual(who);
    expect(readState(state, SECRET, 1_000_000 + 11 * 60_000)).toBeNull();
    expect(readState(state, 'other', 1_000_000)).toBeNull();
    const forged = Buffer.from(
      JSON.stringify({ ...who, storeId: 's2', exp: 9e15 }),
    ).toString('base64url');
    expect(readState(`${forged}.${state.split('.')[1]}`, SECRET)).toBeNull();
    for (const bad of [undefined, '', 'x', 'x.y']) {
      expect(readState(bad, SECRET)).toBeNull();
    }
  });
});
