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
import { open, type CityResponse, type Reader } from 'maxmind';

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

/** Two decimal places is about 1 km: city level, never a street. */
const round2 = (n: number | undefined) =>
  typeof n === 'number' ? Math.round(n * 100) / 100 : null;

/**
 * Approximate visitor location from an IP address, using DB-IP's free
 * "IP to City Lite" database (CC BY 4.0: the admin credits "Locations by
 * DB-IP" where it shows them).
 *
 * The database (about 60 MB to download, 130 MB in memory) isn't bundled.
 * It's fetched in the background after the app starts, into the temp
 * folder, and swapped for the new month's file once a day when one is out.
 * Until it's loaded, lookup() returns null and visits simply get no
 * location; nothing waits on it.
 *
 * GEOIP=off turns it off (and it's off by default when NODE_ENV=test).
 * GEOIP_DB_PATH points at an .mmdb file to use instead of downloading.
 */
@Injectable()
export class GeoIpService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(GeoIpService.name);
  private reader: Reader<CityResponse> | null = null;
  private loadedMonth: string | null = null;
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

  /** Loads this month's database if it isn't already. Never throws. */
  refresh(): Promise<void> {
    if (this.loading) return this.loading;
    this.loading = this.load()
      .catch((err) =>
        this.logger.warn(`Visitor locations unavailable: ${String(err)}`),
      )
      .finally(() => {
        this.loading = null;
      });
    return this.loading;
  }

  private async load() {
    const fixed = this.config.get<string>('GEOIP_DB_PATH');
    if (fixed) {
      if (this.reader) return;
      this.reader = await open<CityResponse>(fixed);
      this.logger.log(`Visitor locations from ${fixed}`);
      return;
    }

    const now = new Date();
    const thisMonth = monthKey(now);
    if (this.loadedMonth === thisMonth) return;

    // The new month's file can appear a day or two late: fall back to
    // last month's.
    const lastMonth = monthKey(
      new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1)),
    );
    for (const month of [thisMonth, lastMonth]) {
      if (month === this.loadedMonth) return;
      const file = join(tmpdir(), `dbip-city-lite-${month}.mmdb`);
      if (!existsSync(file) && !(await this.download(month, file))) continue;
      this.reader = await open<CityResponse>(file);
      this.loadedMonth = month;
      this.logger.log(`Visitor locations loaded (DB-IP ${month})`);
      await this.removeOlderThan(month);
      return;
    }
    throw new Error('no DB-IP City Lite file could be downloaded');
  }

  private async download(month: string, file: string): Promise<boolean> {
    const url = `${DOWNLOAD_BASE}/dbip-city-lite-${month}.mmdb.gz`;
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

  private async removeOlderThan(month: string) {
    try {
      for (const name of await fs.readdir(tmpdir())) {
        const m = /^dbip-city-lite-(\d{4}-\d{2})\.mmdb$/.exec(name);
        if (m && m[1] < month) await fs.rm(join(tmpdir(), name));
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
    if (!this.reader || !ip) return null;
    const addr = ip.startsWith('::ffff:') ? ip.slice(7) : ip;
    if (!isIP(addr)) return null;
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
}
