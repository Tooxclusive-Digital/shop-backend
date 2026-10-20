/**
 * Booking reminders go out once, about a day ahead, against a real
 * database: only for confirmed appointments booked more than a day ahead,
 * never twice, and again on the next sweep if a send failed.
 */
import { randomUUID } from 'crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from 'src/infrastructure/drizzle/schema';
import { BookingRemindersService } from 'src/domains/booking/services/booking-reminders.service';
import { closePool, getPool } from './harness';
import { cleanupTenants, E2E_MARKER } from './fixtures';

const HOUR = 60 * 60 * 1000;

describe('booking reminders', () => {
  let pool: Pool;
  const companyId = randomUUID();
  const storeId = randomUUID();
  const serviceId = randomUUID();
  const resourceId = randomUUID();
  const locationId = randomUUID();
  const now = new Date('2026-11-02T08:00:00.000Z');
  const at = (hours: number) => new Date(now.getTime() + hours * HOUR);

  const ids = {
    due: randomUUID(),
    bookedLate: randomUUID(),
    tooFar: randomUUID(),
    cancelled: randomUUID(),
    pending: randomUUID(),
  };

  const sent: any[] = [];
  const email = {
    sendBookingReminderEmail: jest.fn(async (input: any) => {
      sent.push(input);
    }),
  };
  let reminders: BookingRemindersService;

  const insertAppointment = (
    id: string,
    status: string,
    startsIn: number,
    bookedHoursBefore: number,
  ) =>
    pool.query(
      `INSERT INTO appointments
         (id, company_id, store_id, service_id, resource_id, location_id, guest_name, guest_email,
          start_at, end_at, status, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, 'Ruth Adeyemi', 'ruth@example.test', $7, $8, $9, $10)`,
      [
        id,
        companyId,
        storeId,
        serviceId,
        resourceId,
        locationId,
        at(startsIn),
        at(startsIn + 1),
        status,
        at(startsIn - bookedHoursBefore),
      ],
    );

  beforeAll(async () => {
    pool = getPool();
    await cleanupTenants(pool);
    reminders = new BookingRemindersService(
      drizzle(pool, { schema }) as any,
      email as any,
    );

    const name = `${E2E_MARKER}-reminders-${randomUUID().slice(0, 8)}`;
    await pool.query(
      `INSERT INTO companies (id, name, slug, is_active) VALUES ($1, $2, $2, true)`,
      [companyId, name],
    );
    await pool.query(
      `INSERT INTO stores (id, company_id, name, slug, default_currency, store_email)
       VALUES ($1, $2, 'Ivory Lane', $3, 'NGN', 'hello@ivorylane.example')`,
      [storeId, companyId, `${name}-a`],
    );
    await pool.query(
      `INSERT INTO services (id, company_id, store_id, name, slug, duration_minutes)
       VALUES ($1, $2, $3, 'Silk press', 'silk-press', 60)`,
      [serviceId, companyId, storeId],
    );
    await pool.query(
      `INSERT INTO booking_resources (id, company_id, store_id, name, timezone)
       VALUES ($1, $2, $3, 'Ada', 'Africa/Lagos')`,
      [resourceId, companyId, storeId],
    );
    await pool.query(
      `INSERT INTO booking_locations (id, company_id, store_id, name, address_line, city, directions)
       VALUES ($1, $2, $3, 'Ivory Lane studio', '12 Admiralty Way', 'Lekki', 'Second floor')`,
      [locationId, companyId, storeId],
    );

    // Each an hour apart, so none overlaps on the one resource.
    await insertAppointment(ids.due, 'confirmed', 20, 72);
    await insertAppointment(ids.bookedLate, 'confirmed', 21, 3);
    await insertAppointment(ids.tooFar, 'confirmed', 30, 72);
    await insertAppointment(ids.cancelled, 'cancelled', 22, 72);
    await insertAppointment(ids.pending, 'pending', 23, 72);
  });

  afterAll(async () => {
    await pool.query(`DELETE FROM appointments WHERE company_id = $1`, [
      companyId,
    ]);
    await pool.query(`DELETE FROM companies WHERE id = $1`, [companyId]);
    await cleanupTenants(pool);
    await closePool();
  });

  beforeEach(() => {
    sent.length = 0;
    email.sendBookingReminderEmail.mockClear();
  });

  it('reminds a confirmed booking made more than a day ahead, and no other', async () => {
    expect(await reminders.sendDueReminders(now)).toBe(1);

    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      toEmail: 'ruth@example.test',
      companyId,
      storeId,
      serviceName: 'Silk press',
      durationMinutes: 60,
      timezone: 'Africa/Lagos',
      storeName: 'Ivory Lane',
      contactEmail: 'hello@ivorylane.example',
      location: 'Ivory Lane studio, 12 Admiralty Way, Lekki',
      directions: 'Second floor',
      reference: ids.due.slice(0, 8).toUpperCase(),
    });
  });

  it('never sends the same reminder twice', async () => {
    expect(await reminders.sendDueReminders(now)).toBe(0);
    expect(email.sendBookingReminderEmail).not.toHaveBeenCalled();
  });

  it('retries on the next sweep when a send fails', async () => {
    // The booking that was too far out comes into the window an hour later.
    const later = new Date(now.getTime() + 7 * HOUR);
    email.sendBookingReminderEmail.mockRejectedValueOnce(new Error('down'));

    expect(await reminders.sendDueReminders(later)).toBe(0);
    expect(await reminders.sendDueReminders(later)).toBe(1);

    expect(email.sendBookingReminderEmail).toHaveBeenCalledTimes(2);
    const { rows } = await pool.query(
      `SELECT metadata ->> 'reminderSentAt' AS sent FROM appointments WHERE id = $1`,
      [ids.tooFar],
    );
    expect(rows[0].sent).toBe(later.toISOString());
  });
});
