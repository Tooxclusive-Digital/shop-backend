import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Resend } from 'resend';
import { withPlainText } from './layout/plain-text';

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
      send(withPlainText(payload), options)) as typeof emails.send;

    const batch = this.client.batch;
    const sendBatch = batch.send.bind(batch);
    batch.send = ((payloads: any[], options?: any) =>
      sendBatch(payloads.map(withPlainText), options)) as typeof batch.send;
  }
}
