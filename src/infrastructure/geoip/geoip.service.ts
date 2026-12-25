import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createWriteStream, existsSync, promises as fs } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { pipeline } from 'stream/promises';
import { Readable } from 'stream';
import { createGunzip } from 'zlib';
import { isIP } from 'net';
import {
  open,
  type AsnResponse,
  type CityResponse,
  type Reader,
  type Response,
} from 'maxmind';

export type GeoLocation = {
  /** ISO 3166-1 alpha-2, e.g. "NG". */
  country: string | null;
  /** State or province, e.g. "Lagos". */
  region: string | null;
  city: string | null;
  latitude: number | null;
  longitude: number | null;
};

const DOWNLOAD_BASE = 'https://download.db-ip.com/free';
const CHECK_EVERY_MS = 24 * 3600_000;

/** "2026-11" for a date, the shape DB-IP names its monthly files with. */
const monthKey = (d: Date) =>
  `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;

/** DB-IP's two free files: where an address is, and whose network it's on. */
type Database = 'city' | 'asn';

/** Two decimal places is about 1 km: city level, never a street. */
const round2 = (n: number | undefined) =>
  typeof n === 'number' ? Math.round(n * 100) / 100 : null;

/**
 * Approximate visitor location from an IP address, and the network it's on,
 * using DB-IP's free "IP to City Lite" and "IP to ASN Lite" databases (CC
 * BY 4.0: the admin credits "Locations by DB-IP" where it shows them).
 *
 * The databases (about 60 MB and 5 MB to download; the first takes 130 MB
 * in memory) aren't bundled. They're fetched in the background after the
 * app starts, into the temp folder, and swapped for the new month's files
 * once a day when those are out. Until one is loaded its lookup returns
 * null, and visits simply go without; nothing waits on it, and neither
 * waits on the other.
 *
 * GEOIP=off turns both off (and it's off by default when NODE_ENV=test).
 * GEOIP_DB_PATH and GEOIP_ASN_DB_PATH point at .mmdb files to use instead
 * of downloading.
 */
@Injectable()
export class GeoIpService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(GeoIpService.name);
  private reader: Reader<CityResponse> | null = null;
  private networks: Reader<AsnResponse> | null = null;
  private loadedMonth: Partial<Record<Database, string>> = {};
  private timer: NodeJS.Timeout | null = null;
  private loading: Promise<void> | null = null;

  constructor(private readonly config: ConfigService) {}

  private get enabled() {
    // Off by default under tests: a test run must never download 60 MB.
    const fallback = process.env.NODE_ENV === 'test' ? 'off' : 'on';
    return (
      (this.config.get<string>('GEOIP') ?? fallback).toLowerCase() !== 'off'
    );
  }

  onModuleInit() {
    if (!this.enabled) return;
    // Never block startup on a 60 MB download.
    void this.refresh();
    this.timer = setInterval(() => void this.refresh(), CHECK_EVERY_MS);
    this.timer.unref();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  /** Loads this month's databases if they aren't already. Never throws. */
  refresh(): Promise<void> {
    if (this.loading) return this.loading;
    this.loading = this.loadBoth().finally(() => {
      this.loading = null;
    });
    return this.loading;
  }

  private async loadBoth(): Promise<void> {
    await this.load<CityResponse>(
      'city',
      'GEOIP_DB_PATH',
      (reader) => (this.reader = reader),
    ).catch((err) =>
      this.logger.warn(`Visitor locations unavailable: ${String(err)}`),
    );
    await this.load<AsnResponse>(
      'asn',
      'GEOIP_ASN_DB_PATH',
      (reader) => (this.networks = reader),
    ).catch((err) =>
      this.logger.warn(`Visitor networks unavailable: ${String(err)}`),
    );
  }

  private async load<T extends Response>(
    kind: Database,
    pathSetting: string,
    use: (reader: Reader<T>) => void,
  ) {
    const fixed = this.config.get<string>(pathSetting);
    if (fixed) {
      if (this.loadedMonth[kind]) return;
      use(await open<T>(fixed));
      this.loadedMonth[kind] = 'fixed';
      this.logger.log(`Visitor data (${kind}) from ${fixed}`);
      return;
    }

    const now = new Date();
    const thisMonth = monthKey(now);
    if (this.loadedMonth[kind] === thisMonth) return;

    // The new month's file can appear a day or two late: fall back to
    // last month's.
    const lastMonth = monthKey(
      new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1)),
    );
    for (const month of [thisMonth, lastMonth]) {
      if (month === this.loadedMonth[kind]) return;
      const name = `dbip-${kind}-lite-${month}.mmdb`;
      const file = join(tmpdir(), name);
      if (!existsSync(file) && !(await this.download(name, file))) continue;
      use(await open<T>(file));
      this.loadedMonth[kind] = month;
      this.logger.log(`Visitor data (${kind}) loaded (DB-IP ${month})`);
      await this.removeOlderThan(kind, month);
      return;
    }
    throw new Error(`no DB-IP ${kind} file could be downloaded`);
  }

  private async download(name: string, file: string): Promise<boolean> {
    const url = `${DOWNLOAD_BASE}/${name}.gz`;
    const res = await fetch(url);
    if (!res.ok || !res.body) return false;
    // Written to a temp name first, so a half-finished download is never
    // opened as the database.
    const partial = `${file}.partial`;
    await pipeline(
      Readable.fromWeb(res.body as any),
      createGunzip(),
      createWriteStream(partial),
    );
    await fs.rename(partial, file);
    return true;
  }

  private async removeOlderThan(kind: Database, month: string) {
    try {
      for (const name of await fs.readdir(tmpdir())) {
        const m = /^dbip-(city|asn)-lite-(\d{4}-\d{2})\.mmdb$/.exec(name);
        if (m && m[1] === kind && m[2] < month)
          await fs.rm(join(tmpdir(), name));
      }
    } catch {
      // Tidying only.
    }
  }

  /**
   * City-level location for a visitor's IP, or null when the database
   * isn't loaded, the IP is private or unknown, or the lookup fails.
   */
  lookup(ip: string | null | undefined): GeoLocation | null {
    const addr = plainAddress(ip);
    if (!this.reader || !addr) return null;
    try {
      const r = this.reader.get(addr);
      if (!r?.country?.iso_code) return null;
      return {
        country: r.country.iso_code,
        region: r.subdivisions?.[0]?.names?.en ?? null,
        city: r.city?.names?.en ?? null,
        latitude: round2(r.location?.latitude),
        longitude: round2(r.location?.longitude),
      };
    } catch {
      return null;
    }
  }

  /**
   * The AS number of the network a visitor's IP is on (the company that
   * runs it: an internet provider, or a cloud), or null when it isn't known.
   */
  network(ip: string | null | undefined): number | null {
    const addr = plainAddress(ip);
    if (!this.networks || !addr) return null;
    try {
      return this.networks.get(addr)?.autonomous_system_number ?? null;
    } catch {
      return null;
    }
  }
}

/** The address itself, without the prefix IPv6 puts on an IPv4 one. */
function plainAddress(ip: string | null | undefined): string | null {
  if (!ip) return null;
  const addr = ip.startsWith('::ffff:') ? ip.slice(7) : ip;
  return isIP(addr) ? addr : null;
}
