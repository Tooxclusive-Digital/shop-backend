/**
 * Creates the Paystack plans that plan auto-renewal charges
 * (docs/paystack-auto-renew/plan.md, Phase 2), one per self-serve plan and
 * billing cycle, priced from subscription_plans.
 *
 *   PAYSTACK_SYNC_SECRET_KEY=sk_test_… DATABASE_URL=… npx ts-node tools/sync-paystack-billing-plans.ts
 *   PAYSTACK_SYNC_SECRET_KEY=sk_test_… DATABASE_URL=… npx ts-node tools/sync-paystack-billing-plans.ts --create
 *
 * Run it with the test key first, then the live key.
 *
 * - The database is only read: the session is read-only.
 * - Without --create it only reports what it would do.
 * - A Paystack plan that already exists with our name, price and interval
 *   is reused, never duplicated. One with our name but another price is
 *   reported and left alone: changing a price on Paystack also changes what
 *   existing subscribers pay (findings E7), so that's a deliberate step.
 * - It never writes our database. It prints the UPDATE for you to run.
 */
import { Pool } from 'pg';

type Cycle = 'monthly' | 'quarterly' | 'semiannual' | 'annual';

const CYCLES: {
  cycle: Cycle;
  priceColumn: string;
  codeColumn: string;
  interval: string;
  label: string;
}[] = [
  {
    cycle: 'monthly',
    priceColumn: 'monthly_price_ngn',
    codeColumn: 'paystack_monthly_plan_code',
    interval: 'monthly',
    label: 'monthly',
  },
  {
    cycle: 'quarterly',
    priceColumn: 'quarterly_price_ngn',
    codeColumn: 'paystack_quarterly_plan_code',
    interval: 'quarterly',
    label: 'every 3 months',
  },
  {
    cycle: 'semiannual',
    priceColumn: 'semiannual_price_ngn',
    codeColumn: 'paystack_semiannual_plan_code',
    interval: 'biannually',
    label: 'every 6 months',
  },
  {
    cycle: 'annual',
    priceColumn: 'annual_price_ngn',
    codeColumn: 'paystack_annual_plan_code',
    interval: 'annually',
    label: 'yearly',
  },
];

const key = process.env.PAYSTACK_SYNC_SECRET_KEY ?? '';
const databaseUrl = process.env.DATABASE_URL ?? '';
const create = process.argv.includes('--create');

async function paystack(
  path: string,
  init?: { method: string; body: unknown },
) {
  const res = await fetch(`https://api.paystack.co${path}`, {
    method: init?.method ?? 'GET',
    headers: {
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json',
    },
    body: init ? JSON.stringify(init.body) : undefined,
  });
  const body: any = await res.json();
  if (!body?.status) {
    throw new Error(`Paystack ${path}: ${body?.message ?? res.status}`);
  }
  return body;
}

async function existingPlans() {
  const plans: any[] = [];
  for (let page = 1; ; page++) {
    const body = await paystack(`/plan?perPage=100&page=${page}`);
    plans.push(...(body.data ?? []));
    if (page >= (body.meta?.pageCount ?? 1)) return plans;
  }
}

function sqlString(value: string) {
  return `'${value.replace(/'/g, "''")}'`;
}

async function main() {
  if (!/^sk_(test|live)_/.test(key)) {
    throw new Error(
      'Set PAYSTACK_SYNC_SECRET_KEY to a sk_test_ or sk_live_ key.',
    );
  }
  if (!databaseUrl) throw new Error('Set DATABASE_URL.');
  const mode = key.startsWith('sk_live_') ? 'LIVE' : 'test';
  console.log(
    `Paystack ${mode} mode. ${create ? 'Creating' : 'Dry run: nothing is created'}.\n`,
  );

  const pool = new Pool({
    connectionString: databaseUrl,
    options: '-c default_transaction_read_only=on',
  });
  const { rows: plans } = await pool.query(
    `SELECT * FROM subscription_plans
     WHERE is_active AND name NOT IN ('Free', 'Enterprise')
     ORDER BY sort_order`,
  );
  await pool.end();

  const onPaystack = await existingPlans();
  const updates: string[] = [];
  let problems = 0;

  for (const plan of plans) {
    const sets: string[] = [];
    for (const c of CYCLES) {
      const priceNGN = Number(plan[c.priceColumn] ?? 0);
      if (!(priceNGN > 0)) {
        console.log(`  ${plan.name} ${c.cycle}: no price, skipped`);
        continue;
      }
      const amountKobo = priceNGN * 100;
      // Shown to the merchant on Paystack's manage-subscription page.
      const name = `SalesCenta ${plan.name}, ${c.label}`;
      const named = onPaystack.filter((p) => p.name === name);
      const match = named.find(
        (p) =>
          p.amount === amountKobo &&
          p.interval === c.interval &&
          p.currency === 'NGN',
      );

      let code: string | null = match?.plan_code ?? null;
      if (match) {
        console.log(`  ${name}: exists, ${code}`);
      } else if (named.length) {
        problems++;
        console.log(
          `  ${name}: PRICE DIFFERS on Paystack (${named.map((p) => `${p.plan_code} ${p.amount} kobo ${p.interval}`).join('; ')}), expected ${amountKobo} kobo ${c.interval}. Left alone.`,
        );
        continue;
      } else if (!create) {
        console.log(
          `  ${name}: would create, ₦${priceNGN.toLocaleString()} ${c.interval}`,
        );
        continue;
      } else {
        const body = await paystack('/plan', {
          method: 'POST',
          body: {
            name,
            amount: amountKobo,
            interval: c.interval,
            currency: 'NGN',
            description: `Auto-renewal for SalesCenta ${plan.name}, ${c.label}.`,
            send_invoices: false,
            send_sms: false,
          },
        });
        code = body.data?.plan_code;
        console.log(`  ${name}: created, ${code}`);
      }

      if (code && plan[c.codeColumn] !== code) {
        sets.push(`${c.codeColumn} = ${sqlString(code)}`);
      }
    }
    if (sets.length) {
      updates.push(
        `UPDATE subscription_plans SET ${sets.join(', ')} WHERE id = ${sqlString(plan.id)};`,
      );
    }
  }

  console.log('');
  if (problems) {
    console.log(
      `${problems} plan(s) have a different price on Paystack; see above.`,
    );
  }
  if (!updates.length) {
    console.log('Nothing to update in subscription_plans.');
    return;
  }
  console.log(
    `Run this against the ${mode === 'LIVE' ? 'production' : 'matching'} database:\n`,
  );
  console.log('BEGIN;');
  for (const u of updates) console.log(u);
  console.log('COMMIT;');
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
