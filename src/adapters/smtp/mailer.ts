import { createTransport as createNodemailerTransport } from 'nodemailer';
import type { Mailer } from '../../app/ports';
import type { SmtpConfig } from '../../config';
import type { Email } from '../../domain/emails';

export type MailTransport = {
  sendMail(options: {
    from: string;
    to: string;
    subject: string;
    html: string;
    text: string;
  }): Promise<unknown>;
};

export function createTransport(smtp: SmtpConfig): MailTransport & { close(): void } {
  return createNodemailerTransport({
    host: smtp.host,
    port: smtp.port,
    secure: smtp.secure,
    auth: smtp.user ? { user: smtp.user, pass: smtp.password } : undefined,
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
  });
}

export class SmtpMailer implements Mailer {
  constructor(
    private readonly transport: MailTransport,
    private readonly from: string,
  ) {}

  async send(email: Email): Promise<void> {
    await this.transport.sendMail({ from: this.from, ...email });
  }
}
