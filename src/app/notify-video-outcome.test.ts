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
    if (this.markDoneFails) throw new Error('redis down');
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
  test('sends the e-mail and marks the message as sent', async () => {
    const { store, mailer, useCase } = setup();

    expect(await useCase.execute(event)).toBe('sent');
    expect(mailer.sent).toHaveLength(1);
    expect(mailer.sent[0]?.to).toBe('lucas@example.com');
    expect(store.state.get(event.messageId)).toBe('sent');
  });

  test('does not send the same message again', async () => {
    const { mailer, useCase } = setup();
    await useCase.execute(event);

    expect(await useCase.execute(event)).toBe('duplicate');
    expect(mailer.sent).toHaveLength(1);
  });

  test('a send in flight (pending) throws InFlightError without sending', async () => {
    const { store, mailer, useCase } = setup();
    store.state.set(event.messageId, 'pending');

    await expect(useCase.execute(event)).rejects.toBeInstanceOf(InFlightError);
    expect(mailer.sent).toHaveLength(0);
  });

  test('a sent e-mail counts as sent even if marking fails', async () => {
    const { store, mailer, useCase } = setup();
    store.markDoneFails = true;

    expect(await useCase.execute(event)).toBe('sent');
    expect(mailer.sent).toHaveLength(1);
  });

  test('releases the key and throws SendFailedError when the send fails', async () => {
    const { store, mailer, useCase } = setup();
    const smtpError = new Error('ECONNREFUSED');
    mailer.failWith = smtpError;

    const error = await useCase.execute(event).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(SendFailedError);
    expect((error as SendFailedError).cause).toBe(smtpError);
    expect(store.released).toEqual([event.messageId]);
  });

  test('propagates a store error without sending', async () => {
    const { store, mailer, useCase } = setup();
    store.failWith = new Error('redis down');

    const error = await useCase.execute(event).catch((e: unknown) => e);

    expect(error).toBe(store.failWith);
    expect(error).not.toBeInstanceOf(SendFailedError);
    expect(mailer.sent).toHaveLength(0);
  });
});
