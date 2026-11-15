/// <reference types="jest" />
import { ConfigService } from '@nestjs/config';
import { GeoIpService } from '../geoip.service';

const service = (env: Record<string, string> = {}) =>
  new GeoIpService({ get: (k: string) => env[k] } as unknown as ConfigService);

describe('GeoIpService', () => {
  it('returns nothing until the database is loaded', () => {
    expect(service().lookup('102.89.32.1')).toBeNull();
  });

  it('never downloads under tests unless asked', () => {
    const s = service();
    const refresh = jest.spyOn(s, 'refresh');
    s.onModuleInit();
    expect(refresh).not.toHaveBeenCalled();
  });

  describe('with a database', () => {
    const s = service();
    const get = jest.fn();
    (s as any).reader = { get };

    beforeEach(() => get.mockReset());

    it('gives city, region, country and coordinates rounded to ~1 km', () => {
      get.mockReturnValue({
        country: { iso_code: 'NG' },
        subdivisions: [{ names: { en: 'Lagos' } }],
        city: { names: { en: 'Ikeja' } },
        location: { latitude: 6.601838, longitude: 3.351486 },
      });
      expect(s.lookup('102.89.32.1')).toEqual({
        country: 'NG',
        region: 'Lagos',
        city: 'Ikeja',
        latitude: 6.6,
        longitude: 3.35,
      });
    });

    it('reads an IPv4 address written the IPv6 way', () => {
      get.mockReturnValue({ country: { iso_code: 'NG' } });
      s.lookup('::ffff:102.89.32.1');
      expect(get).toHaveBeenCalledWith('102.89.32.1');
    });

    it.each([['not-an-ip'], [''], [null], [undefined]])('ignores %p', (ip) => {
      expect(s.lookup(ip as any)).toBeNull();
      expect(get).not.toHaveBeenCalled();
    });

    it('returns nothing for an address with no country (private ranges)', () => {
      get.mockReturnValue(null);
      expect(s.lookup('10.0.0.1')).toBeNull();
    });

    it('never throws on a bad record', () => {
      get.mockImplementation(() => {
        throw new Error('corrupt');
      });
      expect(s.lookup('102.89.32.1')).toBeNull();
    });
  });
});
