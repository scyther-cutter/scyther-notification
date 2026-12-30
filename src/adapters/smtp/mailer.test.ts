import { describe, expect, test } from 'bun:test';
import { SmtpMailer, type MailTransport } from './mailer';

describe('SmtpMailer', () => {
  test('sends with sender, recipient, HTML and text', async () => {
    const sent: unknown[] = [];
    const transport: MailTransport = {
      sendMail: async (options) => {
        sent.push(options);
        return {};
      },
    };

    await new SmtpMailer(transport, 'Scyther <nao-responda@scyther.local>').send({
      to: 'lucas@example.com',
      subject: 'Assunto',
      html: '<p>oi</p>',
      text: 'oi',
    });

    expect(sent).toEqual([
      {
        from: 'Scyther <nao-responda@scyther.local>',
        to: 'lucas@example.com',
        subject: 'Assunto',
        html: '<p>oi</p>',
        text: 'oi',
      },
    ]);
  });

  test('propagates the transport error', async () => {
    const transport: MailTransport = {
      sendMail: async () => Promise.reject(new Error('ECONNREFUSED')),
    };

    await expect(
      new SmtpMailer(transport, 'x@y.z').send({ to: 'a@b.c', subject: 's', html: 'h', text: 't' }),
    ).rejects.toThrow('ECONNREFUSED');
  });
});
