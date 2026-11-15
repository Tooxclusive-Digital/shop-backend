import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Resend } from 'resend';
import { withPlainText } from './layout/plain-text';
import { isDemoRequest } from 'src/domains/demo/demo-context';
import { isDemoAddress } from 'src/domains/demo/demo-rules';

/**
 * The public demo (docs/demo/plan.md) sends no real mail. A message is
 * dropped, as if Resend had accepted it, when it's sent while handling a
 * demo request, when every recipient is one of the demo's made-up people,
 * or when it's from a .invalid address (EmailSenderService gives the demo
 * store one, for mail sent from background jobs, outside any request).
 */
export const DEMO_SENDER_DOMAIN = 'demo.salescenta.invalid';

function suppressedForDemo(payload: any): boolean {
  if (isDemoRequest()) return true;
  const from = String(payload?.from ?? '');
  if (/\.invalid>?\s*$/i.test(from)) return true;
  const to = ([] as unknown[]).concat(payload?.to ?? []).map(String);
  return to.length > 0 && to.every(isDemoAddress);
}

const DEMO_SENT = { data: { id: 'demo-not-sent' }, error: null, headers: null };

@Injectable()
export class ResendProvider {
  public readonly client: Resend;

  constructor(private config: ConfigService) {
    this.client = new Resend(this.config.get<string>('RESEND_API_KEY'));

    // Every message gets a plain-text part: the one an email template
    // wrote for itself, or one converted from the HTML. Done here so the
    // services that send mail don't each have to remember it.
    const emails = this.client.emails;
    const send = emails.send.bind(emails);
    emails.send = ((payload: any, options?: any) =>
      suppressedForDemo(payload)
        ? Promise.resolve(DEMO_SENT)
        : send(withPlainText(payload), options)) as typeof emails.send;

    const batch = this.client.batch;
    const sendBatch = batch.send.bind(batch);
    batch.send = ((payloads: any[], options?: any) => {
      const real = payloads.filter((p) => !suppressedForDemo(p));
      if (!real.length) {
        return Promise.resolve({
          data: { data: [] },
          error: null,
          headers: null,
        });
      }
      return sendBatch(real.map(withPlainText), options);
    }) as typeof batch.send;
  }
}
