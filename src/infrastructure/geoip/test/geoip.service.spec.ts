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

  describe('network', () => {
    const s = service();
    const get = jest.fn();
    (s as any).networks = { get };

    beforeEach(() => get.mockReset());

    it('gives the AS number of the network an address is on', () => {
      get.mockReturnValue({ autonomous_system_number: 32934 });
      expect(s.network('::ffff:31.13.24.1')).toBe(32934);
      expect(get).toHaveBeenCalledWith('31.13.24.1');
    });

    it('is null when unknown, unreadable or not loaded', () => {
      get.mockReturnValue(null);
      expect(s.network('10.0.0.1')).toBeNull();
      get.mockImplementation(() => {
        throw new Error('corrupt');
      });
      expect(s.network('31.13.24.1')).toBeNull();
      expect(s.network('nonsense')).toBeNull();
      expect(service().network('31.13.24.1')).toBeNull();
    });
  });

  it('starts all the same when neither file can be opened', async () => {
    const s = service({ GEOIP_DB_PATH: '/no/such/a', GEOIP_ASN_DB_PATH: '/b' });
    jest.spyOn((s as any).logger, 'warn').mockImplementation(() => undefined);
    await expect(s.refresh()).resolves.toBeUndefined();
    expect(s.lookup('31.13.24.1')).toBeNull();
    expect(s.network('31.13.24.1')).toBeNull();
  });
});
