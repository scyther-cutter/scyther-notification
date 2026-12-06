import { describe, expect, test } from 'bun:test';
import failedExample from '../../contracts/examples/evt.video.failed.json';
import type { Email } from '../domain/emails';
import { decodeEvent } from '../domain/events';
import { InFlightError, NotifyVideoOutcome, SendFailedError } from './notify-video-outcome';
import type { ClaimResult, IdempotencyStore, Mailer } from './ports';

const event = decodeEvent(JSON.stringify(failedExample));

class FakeStore implements IdempotencyStore {
  state = new Map<string, 'pending' | 'sent'>();
  released: string[] = [];
  failWith?: Error;
  markDoneFails = false;

  async claim(messageId: string): Promise<ClaimResult> {
    if (this.failWith) throw this.failWith;
    const current = this.state.get(messageId);
    if (current === 'sent') return 'done';
    if (current === 'pending') return 'in_flight';
    this.state.set(messageId, 'pending');
    return 'claimed';
  }

  async markDone(messageId: string) {
    if (this.markDoneFails) throw new Error('redis caiu');
    this.state.set(messageId, 'sent');
  }

  async release(messageId: string) {
    this.released.push(messageId);
    this.state.delete(messageId);
  }
}

class FakeMailer implements Mailer {
  sent: Email[] = [];
  failWith?: Error;

  async send(email: Email) {
    if (this.failWith) throw this.failWith;
    this.sent.push(email);
  }
}

const setup = () => {
  const store = new FakeStore();
  const mailer = new FakeMailer();
  const useCase = new NotifyVideoOutcome({ store, mailer, webBaseUrl: 'https://app.test' });
  return { store, mailer, useCase };
};

describe('NotifyVideoOutcome', () => {
  test('envia o e-mail e marca a mensagem como enviada', async () => {
    const { store, mailer, useCase } = setup();

    expect(await useCase.execute(event)).toBe('sent');
    expect(mailer.sent).toHaveLength(1);
    expect(mailer.sent[0]?.to).toBe('lucas@example.com');
    expect(store.state.get(event.messageId)).toBe('sent');
  });

  test('não envia de novo a mesma mensagem', async () => {
    const { mailer, useCase } = setup();
    await useCase.execute(event);

    expect(await useCase.execute(event)).toBe('duplicate');
    expect(mailer.sent).toHaveLength(1);
  });

  test('envio em curso (pending) lança InFlightError sem enviar', async () => {
    const { store, mailer, useCase } = setup();
    store.state.set(event.messageId, 'pending');

    expect(useCase.execute(event)).rejects.toBeInstanceOf(InFlightError);
    expect(mailer.sent).toHaveLength(0);
  });

  test('e-mail enviado conta como enviado mesmo se marcar falhar', async () => {
    const { store, mailer, useCase } = setup();
    store.markDoneFails = true;

    expect(await useCase.execute(event)).toBe('sent');
    expect(mailer.sent).toHaveLength(1);
  });

  test('libera a chave e lança SendFailedError quando o envio falha', async () => {
    const { store, mailer, useCase } = setup();
    const smtpError = new Error('ECONNREFUSED');
    mailer.failWith = smtpError;

    const error = await useCase.execute(event).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(SendFailedError);
    expect((error as SendFailedError).cause).toBe(smtpError);
    expect(store.released).toEqual([event.messageId]);
  });

  test('propaga erro do store sem enviar', async () => {
    const { store, mailer, useCase } = setup();
    store.failWith = new Error('redis fora do ar');

    const error = await useCase.execute(event).catch((e: unknown) => e);

    expect(error).toBe(store.failWith);
    expect(error).not.toBeInstanceOf(SendFailedError);
    expect(mailer.sent).toHaveLength(0);
  });
});
