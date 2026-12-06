import { renderEmail } from '../domain/emails';
import type { VideoEvent } from '../domain/events';
import type { IdempotencyStore, Mailer } from './ports';

export class SendFailedError extends Error {
  override name = 'SendFailedError';
}

export class InFlightError extends Error {
  override name = 'InFlightError';
}

export type NotifyResult = 'sent' | 'duplicate';

type Deps = { store: IdempotencyStore; mailer: Mailer; webBaseUrl: string };

export class NotifyVideoOutcome {
  constructor(private readonly deps: Deps) {}

  async execute(event: VideoEvent): Promise<NotifyResult> {
    const { store, mailer, webBaseUrl } = this.deps;
    // Erro de template é bug: não pode virar retry de SMTP.
    const email = renderEmail(event, webBaseUrl);

    const claim = await store.claim(event.messageId);
    if (claim === 'done') return 'duplicate';
    if (claim === 'in_flight') throw new InFlightError(`envio de ${event.messageId} em curso`);

    try {
      await mailer.send(email);
    } catch (cause) {
      await store.release(event.messageId);
      throw new SendFailedError(`falha ao enviar o e-mail de ${event.type}`, { cause });
    }

    await store.markDone(event.messageId).catch(() => undefined);
    return 'sent';
  }
}
