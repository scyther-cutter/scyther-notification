import { renderEmail } from '../domain/emails';
import type { VideoEvent } from '../domain/events';
import type { IdempotencyStore, Mailer } from './ports';

export class SendFailedError extends Error {
  override name = 'SendFailedError';
}

export type NotifyResult = 'sent' | 'duplicate';

type Deps = { store: IdempotencyStore; mailer: Mailer; webBaseUrl: string };

export class NotifyVideoOutcome {
  constructor(private readonly deps: Deps) {}

  async execute(event: VideoEvent): Promise<NotifyResult> {
    const { store, mailer, webBaseUrl } = this.deps;
    if (!(await store.claim(event.messageId))) return 'duplicate';

    try {
      await mailer.send(renderEmail(event, webBaseUrl));
    } catch (cause) {
      // Libera a chave para o retry poder enviar de novo.
      await store.release(event.messageId);
      throw new SendFailedError(`falha ao enviar o e-mail de ${event.type}`, { cause });
    }
    return 'sent';
  }
}
