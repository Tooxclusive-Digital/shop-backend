import { coversDestination, regionKey } from '../coverage/region-match';

describe('regionKey', () => {
  it('treats the admin and checkout names for Abuja as the same place', () => {
    expect(regionKey('Abuja Federal Capital Territory')).toBe('fct');
    expect(regionKey('Federal Capital Territory')).toBe('fct');
    expect(regionKey('FCT')).toBe('fct');
    expect(regionKey('Abuja')).toBe('fct');
  });

  it('ignores case, punctuation, spacing and a trailing "State"', () => {
    expect(regionKey('  lagos  ')).toBe('lagos');
    expect(regionKey('Lagos State')).toBe('lagos');
    expect(regionKey('Akwa-Ibom')).toBe('akwa ibom');
    expect(regionKey('Cross  River')).toBe('cross river');
  });
});

describe('coversDestination', () => {
  const lagos = { countryCode: 'NG', states: ['Lagos'] };
  const everywhere = { countryCode: null, states: [] };

  it('matches a listed region however it is spelled', () => {
    expect(coversDestination(lagos, { state: 'lagos state' })).toBe(true);
    expect(
      coversDestination(
        { countryCode: 'NG', states: ['Abuja Federal Capital Territory'] },
        { state: 'FCT' },
      ),
    ).toBe(true);
  });

  it('skips options for other regions', () => {
    expect(coversDestination(lagos, { state: 'Kano' })).toBe(false);
  });

  it('treats an option with no regions as covering every region', () => {
    expect(coversDestination(everywhere, { state: 'Kano' })).toBe(true);
    expect(
      coversDestination({ countryCode: 'NG', states: [] }, { state: 'Kano' }),
    ).toBe(true);
  });

  it('filters by country only when both sides name one', () => {
    expect(
      coversDestination(lagos, { state: 'Lagos', countryCode: 'GH' }),
    ).toBe(false);
    expect(coversDestination(everywhere, { countryCode: 'GH' })).toBe(true);
    expect(coversDestination(lagos, { state: 'Lagos' })).toBe(true);
  });

  it('returns everything when no state is given', () => {
    expect(coversDestination(lagos, {})).toBe(true);
  });
});
