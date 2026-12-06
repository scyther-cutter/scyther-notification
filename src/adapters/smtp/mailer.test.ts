import { describe, expect, test } from 'bun:test';
import { SmtpMailer, type MailTransport } from './mailer';

describe('SmtpMailer', () => {
  test('envia com remetente, destinatário, HTML e texto', async () => {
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

  test('propaga o erro do transporte', async () => {
    const transport: MailTransport = {
      sendMail: async () => Promise.reject(new Error('ECONNREFUSED')),
    };

    expect(
      new SmtpMailer(transport, 'x@y.z').send({ to: 'a@b.c', subject: 's', html: 'h', text: 't' }),
    ).rejects.toThrow('ECONNREFUSED');
  });
});
